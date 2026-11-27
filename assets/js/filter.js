(() => {
  const catalog = document.querySelector('[data-catalog]');
  if (!catalog) return;

  const find = (selector) => catalog.querySelector(selector);
  const findAll = (selector) => Array.from(catalog.querySelectorAll(selector));
  const resultsArea = find('.catalog-results');
  const list = find('.studies__block');
  const searchForm = find('[data-catalog-search]');
  const searchInput = searchForm.elements.q;
  const searchField = searchForm.querySelector('.catalog-search__field');
  const searchQuery = searchInput.parentElement;
  const clearSearch = searchForm.querySelector('[data-clear-search]');
  const sort = find('[data-catalog-sort]');
  const findTag = find('[data-find-filter]');
  const yearFrom = find('[data-year-from]');
  const yearTo = find('[data-year-to]');
  const rangeFrom = find('[data-year-range-from]');
  const rangeTo = find('[data-year-range-to]');
  const chipLists = findAll('[data-selected-chips]');
  const toolbarChipRows = findAll('.catalog-toolbar__selection');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let chipRowAnimation;
  let resultsAnimation;
  let updateFrame = 0;
  let skeletonTimer = 0;
  let scrollAfterUpdate = false;
  const empty = find('.studies__empty');

  const fold = (text) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  const normalize = (text) => fold(text).trim();
  const stripDoiPrefix = (value) => value.replace(/^(?:(?:https?:\/\/)?(?:dx\.)?doi\.org\/|doi:\s*)/, '');
  const split = (value, separator = '|') => (value || '').split(separator).map((part) => part.trim()).filter(Boolean);
  const readYear = (value) => /^\d{4}$/.test(value) && Number(value) > 0 ? Number(value) : null;
  const readPublicationDate = (value) => {
    const parts = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?(?:$|[T ])/u.exec(
      (value || '').trim().replace(/[‐‑‒–−]/gu, '-')
    );
    if (!parts || !readYear(parts[1])) return null;
    const year = Number(parts[1]);
    const month = Number(parts[2]) || 0;
    const day = Number(parts[3]) || 0;
    return { year, month: month <= 12 ? month : 0, day: month > 0 && month <= 12 && day <= 31 ? day : 0 };
  };

  const facetKey = (group, value) => `${group}:${value}`;
  const keyForInput = (input) => facetKey(input.dataset.facet, input.value);
  const inputs = findAll('input[data-facet]');
  const facetInputs = new Map(inputs.map((input) => [keyForInput(input), input]));
  const facetCounters = new Map(inputs.map((input) => [
    keyForInput(input), input.closest('[data-option]').querySelector('[data-facet-count]'),
  ]));
  const criterionCounters = new Map(findAll('[data-criterion-count]').map((counter) => [counter.dataset.criterionCount, counter]));
  const legacyTagKeys = new Map(inputs.filter((input) => input.hasAttribute('data-legacy-tag'))
    .map((input) => [input.value, keyForInput(input)]));
  const keyForTag = (button) => button.dataset.facet
    ? facetKey(button.dataset.facet, button.dataset.tag)
    : legacyTagKeys.get(button.dataset.tag);
  const criteria = new Map(findAll('input[data-criterion]').map((input) => [input.value, input]));
  const tagButtons = findAll('[data-tag]').map((button) => ({ button, key: keyForTag(button) }));
  const tagClasses = new Map();
  for (const { button, key } of tagButtons) {
    const color = Array.from(button.classList).find((name) => /^tag-[a-z]/.test(name));
    if (key && color) tagClasses.set(key, color);
  }

  const stringValues = (values) => Array.isArray(values)
    ? values.filter((value) => typeof value === 'string' && value.trim())
    : [];
  const cards = findAll('.block-studies__card').map((element) => {
    const cardTags = stringValues(JSON.parse(element.dataset.tags || 'null'));
    const cardFacets = new Set(cardTags.map((tag) => legacyTagKeys.get(tag)).filter(Boolean));
    const topics = [...cardTags];
    const structuredFacets = JSON.parse(element.dataset.facets || 'null') || {};
    for (const [group, values] of Object.entries(structuredFacets)) {
      for (const value of stringValues(values)) {
        const key = facetKey(group, value);
        if (facetInputs.has(key)) {
          cardFacets.add(key);
          topics.push(value);
        }
      }
    }
    const title = element.querySelector('.block-studies__title a') || element.querySelector('.block-studies__title');
    const authors = element.querySelector('.block-studies__label');
    return {
      element,
      facets: cardFacets,
      criteria: new Set(split(element.dataset.criteria)),
      date: readPublicationDate(element.dataset.date),
      title: normalize(title.textContent),
      authors: normalize(authors?.textContent || ''),
      highlightFields: [title, authors].filter(Boolean).map((node) => ({ node, text: node.textContent, marked: false })),
      topics: normalize(topics.join(' ')),
      doi: stripDoiPrefix(normalize(element.dataset.doi || '')),
    };
  });

  const levels = findAll('input[data-level]').map((input) => {
    const key = input.dataset.level;
    const options = find(`[data-level-options="${key}"]`);
    const toggle = find(`button[data-level-toggle="${key}"]`);
    const criterionRows = Array.from(options.querySelectorAll('input[data-criterion]'), (criterion) => ({
      row: criterion.closest('[data-option]'),
      value: criterion.value,
      label: normalize(criterion.dataset.label || criterion.value),
    }));
    return {
      key,
      input,
      options,
      toggle,
      label: input.closest('label').textContent.trim(),
      row: input.closest('[data-option]'),
      values: criterionRows.map(({ value }) => value),
      criterionRows,
      expanded: toggle.getAttribute('aria-expanded') === 'true',
      searchExpanded: null,
      count: find(`[data-level-count="${key}"]`),
    };
  });

  const titleForGroup = (element) => normalize(element.querySelector('.catalog-facet__title').textContent);
  const criteriaGroup = find('[data-facet-group="criteria"]');
  const yearsGroup = find('[data-facet-group="publication-year"]');
  const optionGroups = findAll('[data-facet-group]').map((element) => {
    const more = element.querySelector('button[data-more-options]');
    const options = Array.from(element.querySelectorAll('[data-option]')).flatMap((row) => {
      const input = row.querySelector('input[data-facet]');
      return input ? [{
        row,
        labels: [normalize(input.value), normalize(input.dataset.label || input.value)],
        extra: row.hasAttribute('data-extra-option'),
      }] : [];
    });
    return { element, options, more, title: titleForGroup(element) };
  }).filter(({ options }) => options.length);

  const defaultSort = (query) => query ? 'relevance' : 'published';
  const validSorts = new Set(['published', 'oldest', 'relevance']);
  const readState = () => {
    const params = new URLSearchParams(location.search);
    const q = (params.get('q') || '').trim();
    const legacy = params.get('tags') || params.get('tag');
    const legacyTags = legacyTagKeys.has(legacy) ? [legacy] : split(legacy, ',');
    const activeFacets = [
      ...params.getAll('facet'),
      ...legacyTags.map((tag) => legacyTagKeys.get(tag)),
    ];
    const requestedSort = params.get('sort');
    const from = yearFrom ? readYear(params.get('from')) : null;
    const to = yearTo ? readYear(params.get('to')) : null;
    return {
      q,
      sort: validSorts.has(requestedSort) ? requestedSort : defaultSort(q),
      facets: new Set(activeFacets.filter((key) => facetInputs.has(key))),
      criteria: new Set(split(params.get('criteria'), ',').filter((criterion) => criteria.has(criterion))),
      from: from && to && from > to ? null : from,
      to: from && to && from > to ? null : to,
    };
  };
  let state = readState();

  const writeUrl = () => {
    const url = new URL(location.href);
    const setParam = (name, value) => {
      if (value) url.searchParams.set(name, value);
      else url.searchParams.delete(name);
    };
    setParam('q', state.q);
    setParam('sort', state.sort === defaultSort(state.q) ? '' : state.sort);
    url.searchParams.delete('tags');
    url.searchParams.delete('tag');
    url.searchParams.delete('facet');
    for (const key of state.facets) url.searchParams.append('facet', key);
    setParam('criteria', Array.from(state.criteria).join(','));
    setParam('from', state.from);
    setParam('to', state.to);
    if (url.href === location.href) return false;
    history.pushState(null, '', url);
    return true;
  };

  const compareDates = (a, b, direction) => {
    if (!a || !b) return Number(Boolean(b)) - Number(Boolean(a));
    if (a.year !== b.year) return direction * (a.year - b.year);
    if (!a.month || !b.month) return Number(Boolean(b.month)) - Number(Boolean(a.month));
    if (a.month !== b.month) return direction * (a.month - b.month);
    if (!a.day || !b.day) return Number(Boolean(b.day)) - Number(Boolean(a.day));
    return direction * (a.day - b.day);
  };

  const scoreSearch = (card, query, terms) => {
    if (!query) return 0;
    if (card.doi && card.doi === query) return 100;
    let score = 0;
    for (const term of terms) {
      if (card.title.includes(term)) score += 5;
      else if (card.authors.includes(term)) score += 3;
      else if (card.topics.includes(term) || card.doi.includes(term)) score += 2;
      else return -1;
    }
    return score + (card.title.includes(query) ? 10 : 0);
  };

  const highlightMatches = (field, pattern) => {
    if (!pattern || !fold(field.text).match(pattern)) {
      if (field.marked) field.node.textContent = field.text;
      field.marked = false;
      return;
    }

    let searchable = '';
    let offset = 0;
    const positions = [];
    // Match normalized text and keep each match tied to its original spelling.
    for (const char of field.text) {
      const folded = fold(char);
      const end = offset + char.length;
      if (folded) {
        const position = { start: offset, end };
        for (let i = 0; i < folded.length; i += 1) positions.push(position);
        searchable += folded;
      } else if (positions.length) positions[positions.length - 1].end = end;
      offset = end;
    }

    const result = document.createDocumentFragment();
    let cursor = 0;
    for (const match of searchable.matchAll(pattern)) {
      const { start } = positions[match.index];
      const { end } = positions[match.index + match[0].length - 1];
      if (start < cursor) continue;
      const mark = document.createElement('mark');
      mark.className = 'catalog-search-match';
      mark.textContent = field.text.slice(start, end);
      result.append(field.text.slice(cursor, start), mark);
      cursor = end;
    }
    result.append(field.text.slice(cursor));
    field.node.replaceChildren(result);
    field.marked = cursor > 0;
  };

  let orderedCards = cards;
  let lastQuery;
  let lastSort;
  const sortCards = () => {
    if (lastQuery === state.q && lastSort === state.sort) return false;
    const normalized = normalize(state.q);
    const query = stripDoiPrefix(normalized) || normalized;
    const terms = split(query, /\s+/);
    const patternTerms = [...new Set(terms)].sort((a, b) => b.length - a.length)
      .map((term) => term.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&'));
    const pattern = patternTerms.length ? new RegExp(patternTerms.join('|'), 'gu') : null;
    const nextOrder = cards.map((card) => {
      card.score = scoreSearch(card, query, terms);
      if (lastQuery !== state.q) {
        for (const field of card.highlightFields) highlightMatches(field, card.score >= 0 ? pattern : null);
      }
      return card;
    }).sort((a, b) => {
      if (state.sort === 'relevance' && a.score !== b.score) return b.score - a.score;
      return compareDates(a.date, b.date, state.sort === 'oldest' ? 1 : -1);
    });
    let visibleOrderChanged = false;
    if (nextOrder.some((card, index) => orderedCards[index] !== card)) {
      const previousVisibleCards = orderedCards.filter(({ element }) => !element.hidden);
      visibleOrderChanged = nextOrder.filter(({ element }) => !element.hidden)
        .some((card, index) => previousVisibleCards[index] !== card);
      const focused = document.activeElement;
      list.append(...nextOrder.map(({ element }) => element));
      if (list.contains(focused)) focused.focus({ preventScroll: true });
    }
    orderedCards = nextOrder;
    lastQuery = state.q;
    lastSort = state.sort;
    return visibleOrderChanged;
  };

  const displayCount = (count) => `${count} ${count === 1 ? 'study' : 'studies'}`;
  const filterCards = () => {
    const activeGroups = new Map();
    for (const key of state.facets) {
      const group = facetInputs.get(key).dataset.facet;
      if (!activeGroups.has(group)) activeGroups.set(group, []);
      activeGroups.get(group).push(key);
    }
    const requiredCriteria = Array.from(state.criteria);
    const optionCounts = new Map();
    const criterionCounts = new Map();
    let shown = 0;
    let visibilityChanged = false;

    for (const card of orderedCards) {
      const matchesYear = (!state.from && !state.to) ||
        (card.date && (!state.from || card.date.year >= state.from) && (!state.to || card.date.year <= state.to));
      const matchesBase = card.score >= 0 && matchesYear &&
        requiredCriteria.every((criterion) => card.criteria.has(criterion));
      let missingGroup = null;
      let misses = 0;
      if (matchesBase) {
        for (const [group, keys] of activeGroups) {
          if (keys.some((key) => card.facets.has(key))) continue;
          missingGroup = group;
          misses += 1;
          if (misses > 1) break;
        }
        // A count ignores selections in its own group and respects all other filters.
        if (misses < 2) {
          for (const key of card.facets) {
            if (!misses || facetInputs.get(key).dataset.facet === missingGroup) {
              optionCounts.set(key, (optionCounts.get(key) || 0) + 1);
            }
          }
        }
      }
      const visible = matchesBase && misses === 0;
      if (card.element.hidden !== !visible) {
        card.element.hidden = !visible;
        visibilityChanged = true;
      }
      if (visible) {
        shown += 1;
        for (const criterion of card.criteria) {
          criterionCounts.set(criterion, (criterionCounts.get(criterion) || 0) + 1);
        }
      }
    }
    for (const [key, input] of facetInputs) {
      const count = optionCounts.get(key) || 0;
      const counter = facetCounters.get(key);
      if (counter && counter.textContent !== String(count)) counter.textContent = String(count);
      input.disabled = count === 0 && !state.facets.has(key);
    }
    for (const [criterion, counter] of criterionCounters) {
      const count = String(criterionCounts.get(criterion) || 0);
      if (counter.textContent !== count) counter.textContent = count;
    }
    for (const count of findAll('[data-result-count], [data-dialog-count]')) {
      const label = displayCount(shown);
      if (count.textContent !== label) count.textContent = label;
    }
    empty.hidden = shown !== 0;
    return visibilityChanged;
  };

  const renderOptionGroups = () => {
    const query = normalize(findTag.value);
    let hasMatch = false;
    for (const { element, options, more, title } of optionGroups) {
      const expanded = more?.getAttribute('aria-expanded') === 'true';
      let matches = 0;
      const matchesTitle = title.includes(query);
      for (const { row, labels, extra } of options) {
        const match = matchesTitle || labels.some((label) => label.includes(query));
        if (match) matches += 1;
        row.hidden = query ? !match : extra && !expanded;
      }
      if (more) {
        more.hidden = !!query;
        more.querySelector('span').textContent = expanded ? 'View less' : `View all ${options.length}`;
      }
      element.hidden = matches === 0;
      hasMatch ||= matches > 0;
    }
    if (criteriaGroup) {
      const matchesTitle = titleForGroup(criteriaGroup).includes(query);
      for (const level of levels) {
        const matchesLevel = matchesTitle || normalize(level.label).includes(query);
        for (const { row, label } of level.criterionRows) row.hidden = !matchesLevel && !label.includes(query);
        const hasMatchingCriterion = level.criterionRows.some(({ row }) => !row.hidden);
        const expanded = query ? hasMatchingCriterion && (level.searchExpanded ?? true) : level.expanded;
        level.row.hidden = !hasMatchingCriterion;
        level.options.hidden = !expanded;
        level.toggle.setAttribute('aria-expanded', String(expanded));
      }
      criteriaGroup.hidden = !levels.some(({ row }) => !row.hidden);
      hasMatch ||= !criteriaGroup.hidden;
    }
    if (yearsGroup) {
      yearsGroup.hidden = !titleForGroup(yearsGroup).includes(query);
      hasMatch ||= !yearsGroup.hidden;
    }
    const noTags = find('[data-no-tags]');
    if (noTags) noTags.hidden = !query || hasMatch;
  };

  const renderSelection = (animateChips) => {
    const chips = [];
    for (const [key, input] of facetInputs) {
      input.checked = state.facets.has(key);
      if (input.checked) chips.push({ type: 'tag', value: key, label: input.dataset.label || input.value, color: tagClasses.get(key) });
    }
    for (const { button, key } of tagButtons) {
      const active = state.facets.has(key);
      button.classList.toggle('tag--active', active);
      if (button.getAttribute('aria-pressed') !== String(active)) button.setAttribute('aria-pressed', String(active));
    }
    for (const [key, input] of criteria) {
      input.checked = state.criteria.has(key);
    }
    for (const { key, label, input, values, count } of levels) {
      const selected = values.filter((value) => state.criteria.has(value));
      input.checked = selected.length === values.length;
      input.indeterminate = selected.length > 0 && !input.checked;
      if (count) count.textContent = `${selected.length}/${values.length}`;
      if (input.checked) {
        chips.push({ type: 'level', value: key, label });
      } else {
        for (const value of selected) {
          chips.push({ type: 'criterion', value, label: criteria.get(value).dataset.label || value.toUpperCase() });
        }
      }
    }
    if (state.from || state.to) {
      let label;
      if (state.from && state.to) label = `${state.from}–${state.to}`;
      else label = state.from ? `From ${state.from}` : `Through ${state.to}`;
      chips.push({ type: 'year', value: '', label });
    }

    const activeRow = animateChips && toolbarChipRows.find((row) => row.getClientRects().length);
    const previousHeight = activeRow ? activeRow.getBoundingClientRect().height : 0;
    chipRowAnimation?.cancel();

    const focusedChip = document.activeElement.closest('[data-chip-type]');
    for (const container of chipLists) {
      const previousIndex = focusedChip ? Array.from(container.children).indexOf(focusedChip) : -1;
      const scrollLeft = container.scrollLeft;
      container.replaceChildren(...chips.map(makeChip));
      container.scrollLeft = scrollLeft;
      const panel = container.closest('[data-selected]');
      if (panel) panel.hidden = chips.length === 0;
      if (previousIndex >= 0) {
        const next = container.children[Math.min(previousIndex, chips.length - 1)];
        const opener = find('[data-open-filters]');
        const fallback = !panel && opener.getClientRects().length ? opener : findTag;
        (next || fallback).focus({ preventScroll: true });
      }
    }

    if (activeRow) {
      const nextHeight = activeRow.getBoundingClientRect().height;
      const distance = Math.abs(nextHeight - previousHeight);
      if (distance >= 1) {
        chipRowAnimation = activeRow.animate({
          blockSize: [`${previousHeight}px`, `${nextHeight}px`],
          overflow: ['clip', 'clip'],
        }, {
          duration: Math.min(215, 100 + distance * 0.75),
          easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
        });
      }
    }
    for (const count of findAll('[data-filter-count]')) {
      count.textContent = String(chips.length);
      count.hidden = chips.length === 0;
    }
    for (const button of findAll('[data-clear-filters]')) button.disabled = !chips.length;
  };

  function makeChip({ type, value, label, color }) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'filter-banner__tag' + (color ? ` ${color}` : '');
    chip.dataset.chipType = type;
    chip.dataset.chipValue = value;
    chip.setAttribute('aria-label', `Remove ${label}`);
    const name = document.createElement('span');
    name.textContent = label;
    const remove = document.createElement('span');
    remove.className = 'filter-banner__x';
    remove.setAttribute('aria-hidden', 'true');
    remove.textContent = '×';
    chip.append(name, remove);
    return chip;
  }

  const renderYears = () => {
    if (yearFrom) {
      yearFrom.setCustomValidity('');
      yearFrom.value = state.from ?? '';
    }
    if (yearTo) {
      yearTo.setCustomValidity('');
      yearTo.value = state.to ?? '';
    }
    if (rangeFrom) rangeFrom.value = state.from ?? rangeFrom.min;
    if (rangeTo) rangeTo.value = state.to ?? rangeTo.max;
  };

  const render = (animate = false) => {
    sort.value = state.sort;
    renderYears();
    const orderChanged = sortCards();
    const visibilityChanged = filterCards();
    const motion = animate && !reduceMotion.matches;
    renderSelection(motion);

    if (!motion) {
      resultsAnimation?.cancel();
    } else if (orderChanged || visibilityChanged) {
      const results = empty.hidden ? list : empty;
      const isContinuing = resultsAnimation?.playState === 'running' && resultsAnimation.effect.target === results;
      const opacity = isContinuing ? Number(getComputedStyle(results).opacity) : 0.92;
      resultsAnimation?.cancel();
      resultsAnimation = results.animate({ opacity: [opacity, 1] }, { duration: 120, easing: 'ease-out' });
    }
  };

  const finishUpdate = (animate) => {
    updateFrame = 0;
    clearTimeout(skeletonTimer);
    skeletonTimer = 0;
    const revealSearch = scrollAfterUpdate;
    scrollAfterUpdate = false;
    try {
      render(animate);
    } finally {
      resultsArea.removeAttribute('data-loading-visible');
      resultsArea.setAttribute('aria-busy', 'false');
    }
    if (revealSearch) {
      searchForm.scrollIntoView({ block: 'start', behavior: reduceMotion.matches ? 'instant' : 'smooth' });
    }
  };

  const commit = ({ animate = !document.activeElement.matches(':focus-visible'), revealSearch = false, showLoading = true } = {}) => {
    const changed = writeUrl();
    scrollAfterUpdate ||= revealSearch;
    if (!showLoading || (!changed && !updateFrame)) {
      cancelAnimationFrame(updateFrame);
      finishUpdate(animate);
      return;
    }
    if (!changed) return;

    if (updateFrame) {
      cancelAnimationFrame(updateFrame);
    } else {
      resultsAnimation?.cancel();
      resultsArea.setAttribute('aria-busy', 'true');
      skeletonTimer = setTimeout(() => {
        skeletonTimer = 0;
        resultsArea.setAttribute('data-loading-visible', '');
      }, 140);
    }
    updateFrame = requestAnimationFrame(() => finishUpdate(animate));
  };

  const toggleValue = (set, value, checked = !set.has(value)) => {
    if (checked) set.add(value);
    else set.delete(value);
  };

  const setYear = (input, side, save = true) => {
    const next = readYear(input.value);
    const opposite = side === 'from' ? state.to : state.from;
    const crossed = next !== null && opposite !== null &&
      (side === 'from' ? next > opposite : next < opposite);
    if (crossed || input.validity.badInput || input.validity.rangeUnderflow || input.validity.rangeOverflow ||
        (input.value && next === null)) {
      if (input.type === 'range') renderYears();
      else {
        if (crossed) input.setCustomValidity('Enter a start year before or equal to the end year.');
        else if (input.value && next === null) input.setCustomValidity('Enter a four-digit year.');
        input.reportValidity();
      }
      return;
    }
    state[side] = next;
    if (save) {
      commit({ showLoading: input.type !== 'range' });
    } else {
      cancelAnimationFrame(updateFrame);
      finishUpdate(false);
    }
  };

  catalog.addEventListener('change', (event) => {
    const input = event.target;
    if (input === sort) state.sort = input.value;
    else if (input.matches('input[data-facet]')) toggleValue(state.facets, keyForInput(input), input.checked);
    else if (input.matches('input[data-criterion]')) toggleValue(state.criteria, input.value, input.checked);
    else if (input.matches('input[data-level]')) {
      const level = levels.find(({ input: levelInput }) => input === levelInput);
      for (const key of level.values) toggleValue(state.criteria, key, input.checked);
    } else if (input === yearFrom || input === rangeFrom) {
      setYear(input, 'from');
      return;
    } else if (input === yearTo || input === rangeTo) {
      setYear(input, 'to');
      return;
    } else return;
    commit();
  });

  const updateSearchField = () => {
    searchQuery.dataset.value = searchInput.value;
    clearSearch.hidden = !searchInput.value && !state.q;
  };

  const submitSearch = (options) => {
    const query = searchInput.value.trim();
    if (state.q !== query) state.sort = defaultSort(query);
    state.q = query;
    searchInput.value = query;
    updateSearchField();
    commit(options);
  };
  searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    submitSearch({ revealSearch: true });
  });
  searchInput.addEventListener('input', updateSearchField);
  searchField.addEventListener('click', (event) => {
    if (event.target !== searchField) return;
    searchInput.focus();
    const end = searchInput.value.length;
    searchInput.setSelectionRange(end, end);
  });
  clearSearch.addEventListener('click', (event) => {
    searchInput.value = '';
    searchInput.focus({ preventScroll: true });
    submitSearch({ animate: event.detail > 0 });
  });
  searchInput.addEventListener('search', () => {
    if (!searchInput.value && state.q) submitSearch();
  });
  for (const [input, side] of [[yearFrom, 'from'], [yearTo, 'to']]) {
    if (!input) continue;
    input.addEventListener('input', () => input.setCustomValidity(''));
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      setYear(input, side);
    });
  }
  for (const [input, side] of [[rangeFrom, 'from'], [rangeTo, 'to']]) {
    input?.addEventListener('input', () => setYear(input, side, false));
  }

  findTag.addEventListener('input', () => {
    for (const level of levels) level.searchExpanded = null;
    renderOptionGroups();
  });
  list.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.detail === 0 || event.button !== 0) return;
    const card = event.target.closest('.block-studies__card');
    if (!card) return;

    const link = event.target.closest('a');
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.containsNode(card, true)) {
      if (link?.matches('.block-studies__title a')) event.preventDefault();
      return;
    }

    if (link || event.target.closest('button, input, select, textarea, label, summary, [contenteditable], .block-studies__progress')) return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    card.querySelector('.block-studies__title a')?.click();
  });

  catalog.addEventListener('click', (event) => {
    const more = event.target.closest('button[data-more-options]');
    if (more) {
      const expanded = more.getAttribute('aria-expanded') === 'true';
      more.setAttribute('aria-expanded', String(!expanded));
      renderOptionGroups();
      return;
    }

    const levelToggle = event.target.closest('button[data-level-toggle]');
    if (levelToggle) {
      const level = levels.find(({ toggle }) => levelToggle === toggle);
      const expanded = levelToggle.getAttribute('aria-expanded') === 'true';
      if (findTag.value.trim()) level.searchExpanded = !expanded;
      else level.expanded = !expanded;
      renderOptionGroups();
      return;
    }

    const tag = event.target.closest('[data-tag]');
    const tagKey = tag ? keyForTag(tag) : null;
    const chip = event.target.closest('[data-chip-type]');
    const clear = event.target.closest('[data-clear-filters]');
    if (facetInputs.has(tagKey)) {
      event.preventDefault();
      toggleValue(state.facets, tagKey);
    } else if (chip) {
      const { chipType, chipValue } = chip.dataset;
      if (chipType === 'tag') state.facets.delete(chipValue);
      if (chipType === 'criterion') state.criteria.delete(chipValue);
      if (chipType === 'level') {
        const level = levels.find(({ key }) => key === chipValue);
        for (const criterion of level.values) state.criteria.delete(criterion);
      }
      if (chipType === 'year') state.from = state.to = null;
    } else if (clear) {
      state.facets.clear();
      state.criteria.clear();
      state.from = state.to = null;
      const focusTarget = clear.closest('[data-filter-panel], dialog') ? findTag : searchInput;
      focusTarget.focus({ preventScroll: true });
    } else return;
    commit({ animate: event.detail > 0 });
  });

  const restore = () => {
    cancelAnimationFrame(updateFrame);
    scrollAfterUpdate = false;
    state = readState();
    searchInput.value = state.q;
    updateSearchField();
    finishUpdate(false);
  };
  window.addEventListener('popstate', restore);
  reduceMotion.addEventListener('change', () => {
    if (!reduceMotion.matches) return;
    chipRowAnimation?.cancel();
    resultsAnimation?.cancel();
  });
  renderOptionGroups();
  restore();

  const dialog = find('dialog[data-filter-dialog]');
  const panel = find('[data-filter-panel]');
  const desktopMount = find('[data-desktop-filters]');
  const mobileMount = find('[data-mobile-filters]');
  const opener = find('[data-open-filters]');
  const dismiss = find('[data-close-filters]');
  const showResults = find('[data-show-results]');
  const mobileView = window.matchMedia('(max-width: 63.9988em)');

  let pageScrollY = 0;
  let savedBodyStyle = null;

  const closeDialog = (instant = false) => {
    if (!dialog.open) return;
    dialog.toggleAttribute('data-instant', instant);
    document.documentElement.classList.remove('catalog-filters-open');
    opener.setAttribute('aria-expanded', 'false');
    dialog.close();
    if (savedBodyStyle !== null) {
      if (savedBodyStyle) document.body.setAttribute('style', savedBodyStyle);
      else document.body.removeAttribute('style');
      savedBodyStyle = null;
      window.scrollTo({ top: pageScrollY, behavior: 'instant' });
    }
    if (mobileView.matches) opener.focus({ preventScroll: true });
  };

  opener.addEventListener('click', (event) => {
    if (dialog.open || !mobileView.matches) return;
    dialog.toggleAttribute('data-instant', event.detail === 0);
    dialog.toggleAttribute('data-pointer-open', event.detail !== 0);
    if (panel.parentElement !== mobileMount) mobileMount.append(panel);
    pageScrollY = window.scrollY;
    savedBodyStyle = document.body.getAttribute('style') || '';
    Object.assign(document.body.style, {
      position: 'fixed', top: `-${pageScrollY}px`, left: '0', right: '0', overflow: 'hidden'
    });
    dialog.showModal();
    document.documentElement.classList.add('catalog-filters-open');
    opener.setAttribute('aria-expanded', 'true');
    dismiss.focus({ preventScroll: true });
  });
  dialog.addEventListener('keydown', () => dialog.removeAttribute('data-pointer-open'));
  dismiss.addEventListener('click', (event) => closeDialog(event.detail === 0));
  showResults.addEventListener('click', (event) => closeDialog(event.detail === 0));
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeDialog(true);
  });
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) closeDialog();
  });
  mobileView.addEventListener('change', () => {
    if (!mobileView.matches) {
      closeDialog(true);
      desktopMount.append(panel);
    }
  });
})();
