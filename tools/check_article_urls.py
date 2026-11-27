#!/usr/bin/env python3
"""Check that an ERCT build and deployment preserve the article URLs in use."""

import argparse
import gzip
import http.client
import json
import os
import re
import socket
import ssl
import sys
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import closing
from html.parser import HTMLParser
from pathlib import Path
from threading import Event
from urllib.parse import quote, unquote, urlsplit


PROTECTED_PATHS = Path(__file__).with_name("protected_article_paths.txt")
ORIGINAL_COUNT = 405
ARTICLE_PREFIX = "/papers/"
ARTICLE_INDEX = "/papers/index.html"
REQUEST_TIMEOUT = 15
WORKERS = 4
REQUEST_ATTEMPTS = 3
TRANSIENT_ERRORS = (TimeoutError, ConnectionError, socket.gaierror, ssl.SSLEOFError, http.client.IncompleteRead)
WIRE_SAFE = "/%:;@!$&'()*+,=-._~"


class CheckError(Exception):
    pass


def origin_url(value):
    parts = urlsplit(value)
    if (parts.scheme != "https" or not parts.hostname or parts.username is not None
            or parts.path not in ("", "/") or parts.query or parts.fragment):
        raise CheckError(f"Expected an HTTPS origin: {value}")
    return f"https://{parts.netloc}"


def decoded_article_path(path):
    if (not path.startswith(ARTICLE_PREFIX) or not path.endswith(".html")
            or path == ARTICLE_INDEX or re.search(r"%(?![0-9a-fA-F]{2})", path)):
        raise CheckError(f"Invalid article path: {path}")
    decoded = unquote(path, errors="strict")
    if (decoded == ARTICLE_INDEX or "\\" in decoded or decoded.count("/") != path.count("/")
            or any(part in ("", ".", "..") for part in decoded[1:].split("/"))
            or any(ord(char) < 32 or ord(char) == 127 for char in decoded)):
        raise CheckError(f"Invalid article path: {path}")
    return decoded


class ArticleLinks(HTMLParser):
    def __init__(self, origin):
        super().__init__()
        self.origin = origin
        self.paths = set()

    def handle_starttag(self, tag, attrs):
        href = dict(attrs).get("href") if tag == "a" else None
        if not href:
            return
        parts = urlsplit(href)
        path = "/" + parts.path if parts.path.startswith("papers/") else parts.path
        if not path.startswith(ARTICLE_PREFIX) or not path.endswith(".html") or path == ARTICLE_INDEX:
            return
        if parts.netloc or parts.scheme:
            if (not self.origin or parts.scheme not in ("", "https")
                    or parts.netloc.lower() != urlsplit(self.origin).netloc.lower()):
                raise CheckError(f"Article link points outside its catalog: {href}")
        if parts.query or parts.fragment:
            raise CheckError(f"Article link must use its plain path: {href}")
        # Keep the exact percent escapes, punctuation and case already in the link.
        wire = quote(path, safe=WIRE_SAFE)
        decoded_article_path(wire)
        self.paths.add(wire)


class ArticleTitle(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = None
        self.titles = []

    def handle_starttag(self, tag, attrs):
        if tag == "h1":
            self.parts = []

    def handle_data(self, data):
        if self.parts is not None:
            self.parts.append(data)

    def handle_endtag(self, tag):
        if tag == "h1" and self.parts is not None:
            title = unicodedata.normalize("NFC", "".join(self.parts))
            self.titles.append(" ".join(title.split()))
            self.parts = None


def catalog_paths(html, label, origin=None):
    parser = ArticleLinks(origin)
    parser.feed(html)
    parser.close()
    if not parser.paths:
        raise CheckError(f"Catalog contains no article links: {label}")
    return parser.paths


def article_title(html, label):
    parser = ArticleTitle()
    parser.feed(html)
    parser.close()
    if parser.parts is not None or len(parser.titles) != 1 or not parser.titles[0]:
        raise CheckError(f"Expected one non-empty article h1: {label}")
    return parser.titles[0]


def connect(origin):
    parts = urlsplit(origin)
    return http.client.HTTPSConnection(parts.hostname, parts.port, timeout=REQUEST_TIMEOUT, context=SSL_CONTEXT)


def fetch(origin, path, bypass=None, connection=None):
    if connection is None:
        with closing(connect(origin)) as single_request:
            return fetch(origin, path, bypass, single_request)
    headers = {"User-Agent": "ERCT-Article-URL-Check/1.0", "Accept": "text/html", "Accept-Encoding": "gzip"}
    if bypass:
        headers["x-vercel-protection-bypass"] = bypass
    for attempt in range(REQUEST_ATTEMPTS):
        last_attempt = attempt == REQUEST_ATTEMPTS - 1
        retry_after_read_error = True
        try:
            connection.request("GET", path, headers=headers)
            with connection.getresponse() as response:
                status = response.status
                location = response.getheader("Location")
                retryable_status = status == 429 or 500 <= status < 600
                retry_after_read_error = retryable_status or (status == 200 and not location)
                compressed = response.getheader("Content-Encoding") == "gzip"
                body = response.read()
        except TRANSIENT_ERRORS as error:
            if last_attempt or not retry_after_read_error:
                raise CheckError(f"Cannot read {origin}{path}: {error}") from error
        except (OSError, http.client.HTTPException) as error:
            raise CheckError(f"Cannot read {origin}{path}: {error}") from error
        else:
            if not retryable_status or last_attempt:
                if status != 200 or location:
                    return status, location, None
                try:
                    if compressed:
                        body = gzip.decompress(body)
                    return status, None, body.decode("utf-8")
                except (OSError, EOFError, UnicodeError) as error:
                    raise CheckError(f"Cannot decode {origin}{path}: {error}") from error
        connection.close()
        time.sleep(0.25 * (attempt + 1))


def require_html(response, origin, path):
    status, location, html = response
    if status != 200 or location or html is None:
        detail = ", response has a Location header" if location else ""
        raise CheckError(f"Expected HTTP 200 from {origin}{path}; got {status}{detail}")
    return html


def fetch_html(origin, path, bypass=None, connection=None):
    return require_html(fetch(origin, path, bypass, connection), origin, path)


def candidate_bypass(candidate):
    response = fetch(candidate, "/")
    status, location, _ = response
    protected = status in (401, 403) and not location
    if status in (302, 307) and location:
        target = urlsplit(location)
        protected = (target.scheme == "https" and target.netloc.lower() == "vercel.com"
                     and target.path in ("/sso-api", "/sso-api/"))

    # Probe once. Only send an existing bypass credential directly to the candidate.
    if protected and urlsplit(candidate).hostname.endswith(".vercel.app"):
        bypass = os.environ.get("VERCEL_AUTOMATION_BYPASS_SECRET")
        if bypass:
            fetch_html(candidate, "/", bypass)
            return bypass
    require_html(response, candidate, "/")
    return None


def baseline_paths():
    lines = PROTECTED_PATHS.read_text(encoding="utf-8").splitlines()
    paths = {line for line in lines if line and not line.startswith("#")}
    if len(paths) != ORIGINAL_COUNT:
        raise CheckError(f"Expected {ORIGINAL_COUNT} original article paths, got {len(paths)}")
    for path in paths:
        decoded_article_path(path)
        if quote(path, safe=WIRE_SAFE) != path:
            raise CheckError(f"Original article path must be URL-encoded: {path}")
    return paths


def listed_paths(origins):
    paths = set()
    for origin in dict.fromkeys(origins):
        paths.update(catalog_paths(fetch_html(origin, "/"), origin, origin))
    return paths


def check_missing(paths, message):
    if paths:
        sample = "\n  ".join(sorted(paths)[:10])
        raise CheckError(f"{message} ({len(paths)}):\n  {sample}")


def read_built_page(site, relative):
    page = site / relative
    if not page.is_file() or not page.resolve().is_relative_to(site):
        raise CheckError(f"Missing build file: {page}")
    return page.read_text(encoding="utf-8")


def prepare(site, manifest, origins):
    site = site.resolve(strict=True)
    built_paths = catalog_paths(read_built_page(site, "index.html"), str(site))
    protected = baseline_paths() | listed_paths(origins)
    check_missing(protected - built_paths, "Protected URL missing from built catalog")
    titles = {
        path: article_title(read_built_page(site, decoded_article_path(path)[1:]), path)
        for path in sorted(protected)
    }
    with manifest.open("x", encoding="utf-8") as handle:
        json.dump({"version": 1, "origins": list(origins), "paths": titles}, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    print(f"Prepared URL manifest for {len(titles)} protected articles.", flush=True)


def verify(manifest, candidate, origins):
    data = json.loads(manifest.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("version") != 1 or data.get("origins") != list(origins):
        raise CheckError("URL manifest has the wrong version or source origins")
    paths = data.get("paths")
    if not isinstance(paths, dict) or any(not isinstance(title, str) or not title.strip() for title in paths.values()):
        raise CheckError("Invalid article titles in URL manifest")
    check_missing(baseline_paths() - paths.keys(), "Original URL missing from manifest")
    for path in paths:
        decoded_article_path(path)

    bypass = candidate_bypass(candidate)
    stop = Event()

    def verify_group(group):
        with closing(connect(candidate)) as connection:
            for path, expected_title in group:
                if stop.is_set():
                    return
                html = fetch_html(candidate, path, bypass, connection)
                if article_title(html, candidate + path) != expected_title:
                    raise CheckError(f"Article h1 differs from the built page: {candidate}{path}")

    print(f"Checking {len(paths)} article URLs on {candidate}.", flush=True)
    items = list(paths.items())
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        tasks = [pool.submit(verify_group, items[offset::WORKERS]) for offset in range(WORKERS)]
        try:
            for task in as_completed(tasks):
                task.result()
        finally:
            stop.set()
    check_missing(listed_paths(origins) - paths.keys(), "New article URLs listed after preparation")
    print(f"Verified HTTP 200 and matching article titles for {len(paths)} protected URLs.", flush=True)


SSL_CONTEXT = ssl.create_default_context()


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="phase", required=True)
    build = commands.add_parser("prepare", help="Check the static build and create a URL manifest")
    build.add_argument("--site", required=True, type=Path)
    deployed = commands.add_parser("verify", help="Verify the staged Vercel candidate")
    deployed.add_argument("--candidate", required=True)
    for phase in (build, deployed):
        phase.add_argument("--manifest", required=True, type=Path)
        phase.add_argument("--original-origin", required=True)
        phase.add_argument("--published-origin", required=True)
    args = parser.parse_args(argv)
    try:
        origins = origin_url(args.original_origin), origin_url(args.published_origin)
        if args.phase == "prepare":
            prepare(args.site, args.manifest, origins)
        else:
            verify(args.manifest, origin_url(args.candidate), origins)
    except (CheckError, OSError, ValueError) as error:
        print(f"ERCT article URL gate: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
