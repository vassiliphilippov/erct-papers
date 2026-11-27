# Validation Tools

Validates YAML front matter structure, required fields, and types.

```bash
ruby tools/validate_paper.rb _papers/*.md
ruby tools/validate_paper.rb _papers/39.md
```

Add filter values to the appropriate group in a study's YAML front matter.

```yaml
facets:
  subject: [Physics]
  education: [Secondary school]
  approach: [Laboratory experiments]
  location: [Kenya]
```

Each group is optional and accepts a list of non-empty strings. Values appear in the catalog after a build when at least one study uses them. Record locations at the level of detail supported by the study and omit the group when the location is unknown.

Existing `tags` are still supported. Tags without a group appear under **Other tags**. Use `facets` for entries that should appear in a specific filter group.

## Release the redesign on Vercel

The redesign source is in the `erct-redesign` branch. Run the release command from a checkout with the local Jekyll dependencies and an authenticated Vercel CLI with access to Glite.

```sh
./bin/deploy-vercel --check-only
./bin/deploy-vercel
```

The release checks the original article paths and the URLs listed by both published catalogs. It stages the build in Glite, checks that every protected URL returns HTTP 200 with the expected study title, then assigns the existing Vercel address. A failed check stops promotion. The helper uses the project's automation secret for protected staging only and keeps it out of the build and command output.
