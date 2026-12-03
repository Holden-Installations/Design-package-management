/* Design Management — design-management-search.js
 * App state, HTML helpers, search index and scoring, local data indexes.
 */
let appData = null;
let isSyncing = false;
let searchTerm = "";
let searchTimer = null;
let paginationWarning = "";
let saveInFlightCount = 0;
let highlightDeliverableId = null;
let liveSyncStarted = false;
let interactionsStarted = false;
let toastTimer = null;

let revisionByDeliverableId = new Map();
let revisionSubitemById = new Map();

let searchIndex = [];
let searchResults = [];

const matchedProjectIds = new Set();
const matchedPackageIds = new Set();
const matchedDeliverableIds = new Set();
const matchedRevisionIds = new Set();

const searchScoreByProjectId = new Map();
const searchScoreByPackageId = new Map();
const searchScoreByDeliverableId = new Map();

const expandedProjectIds = new Set();
const expandedPackageIds = new Set();
const expandedDeliverableIds = new Set();
const openAddFormPackageIds = new Set();

const UI_SETTINGS = Object.freeze({
  autoCollapseProjectSiblings: false,
});

const STATUS_CLASSES = [
  "status-green",
  "status-amber",
  "status-red",
  "status-blue",
  "status-teal",
  "status-draft",
  "status-slate",
  "status-muted",
];

const HTML_ESCAPES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#039;",
};

function escapeHtml(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (character) => HTML_ESCAPES[character],
  );
}

function domId(value) {
  return String(value ?? "").replace(/[^a-zA-Z0-9_-]/g, "-");
}

function normaliseSearch(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function getSearchTokens(value = searchTerm) {
  return normaliseSearch(value).split(/\s+/).filter(Boolean);
}

function highlightMatch(value) {
  const rawValue = String(value ?? "");

  if (!searchTerm) {
    return escapeHtml(rawValue);
  }

  const tokens = getSearchTokens().filter((token) => token.length > 0);
  const lowerValue = rawValue.toLowerCase();
  const ranges = [];

  for (const token of tokens) {
    let fromIndex = 0;
    let matchIndex = lowerValue.indexOf(token, fromIndex);

    while (matchIndex !== -1) {
      ranges.push([matchIndex, matchIndex + token.length]);
      fromIndex = matchIndex + token.length;
      matchIndex = lowerValue.indexOf(token, fromIndex);
    }
  }

  if (!ranges.length) {
    return valueMatchesSearch(rawValue)
      ? `<mark>${escapeHtml(rawValue)}</mark>`
      : escapeHtml(rawValue);
  }

  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);

  const mergedRanges = [];

  for (const range of ranges) {
    const previous = mergedRanges[mergedRanges.length - 1];

    if (!previous || range[0] > previous[1]) {
      mergedRanges.push([...range]);
    } else {
      previous[1] = Math.max(previous[1], range[1]);
    }
  }

  let cursor = 0;
  let html = "";

  for (const [startIndex, endIndex] of mergedRanges) {
    html += escapeHtml(rawValue.slice(cursor, startIndex));
    html += `<mark>${escapeHtml(
            rawValue.slice(startIndex, endIndex),
          )}</mark>`;
    cursor = endIndex;
  }

  html += escapeHtml(rawValue.slice(cursor));

  return html;
}

function boundedEditDistance(a, b, maxDistance) {
  if (a === b) {
    return 0;
  }

  if (Math.abs(a.length - b.length) > maxDistance) {
    return maxDistance + 1;
  }

  let previous = Array.from(
    { length: b.length + 1 },
    (_, index) => index,
  );

  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let rowMinimum = current[0];

    for (let j = 1; j <= b.length; j += 1) {
      const substitutionCost = a[i - 1] === b[j - 1] ? 0 : 1;

      const value = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + substitutionCost,
      );

      current[j] = value;
      rowMinimum = Math.min(rowMinimum, value);
    }

    if (rowMinimum > maxDistance) {
      return maxDistance + 1;
    }

    previous = current;
  }

  return previous[b.length];
}

function scoreTokenAgainstValue(token, normalisedValue, fieldWeight = 0) {
  if (!token || !normalisedValue) {
    return 0;
  }

  if (normalisedValue === token) {
    return 130 + fieldWeight;
  }

  const words = normalisedValue.split(" ").filter(Boolean);

  if (words.includes(token)) {
    return 115 + fieldWeight;
  }

  if (words.some((word) => word.startsWith(token))) {
    return 95 + fieldWeight;
  }

  if (normalisedValue.startsWith(token)) {
    return 90 + fieldWeight;
  }

  if (normalisedValue.includes(token)) {
    return 70 + fieldWeight;
  }

  if (token.length < 4) {
    return 0;
  }

  const maxDistance = token.length >= 8 ? 2 : 1;
  let bestDistance = maxDistance + 1;

  for (const word of words) {
    if (Math.abs(word.length - token.length) > maxDistance) {
      continue;
    }

    bestDistance = Math.min(
      bestDistance,
      boundedEditDistance(token, word, maxDistance),
    );

    if (bestDistance === 1) {
      break;
    }
  }

  return bestDistance <= maxDistance
    ? 48 + fieldWeight - bestDistance * 6
    : 0;
}

function valueMatchesSearch(value) {
  if (!searchTerm) {
    return false;
  }

  const normalisedValue = normaliseSearch(value);

  return getSearchTokens().some(
    (token) => scoreTokenAgainstValue(token, normalisedValue) > 0,
  );
}

function getColumnText(item, columnId) {
  return (
    item?.column_values?.find((column) => column.id === columnId)?.text ||
    ""
  );
}

function addSearchIndexRecord({
  project,
  pkg = null,
  deliverable = null,
  revision = null,
}) {
  const category = deliverable
    ? getColumnText(deliverable, CONFIG.packageCategoryColumn)
    : "";

  const revisionCode = getColumnText(revision, "text_mm6k63yk");
  const dateIssued = getColumnText(revision, "date_mm6krfrv");
  const statusReceived = getColumnText(
    revision,
    CONFIG.statusReceivedColumn,
  );
  const action = getColumnText(revision, "color_mm6v5zh2");
  const version = getColumnText(revision, CONFIG.revisionVersionColumn);

  const fields = [
    { value: project?.name, weight: 22 },
    { value: pkg?.name, weight: 24 },
    { value: deliverable?.name, weight: 30 },
    { value: category, weight: 14 },
    { value: revisionCode, weight: 34 },
    { value: dateIssued, weight: 8 },
    { value: formatDate(dateIssued), weight: 8 },
    { value: statusReceived, weight: 12 },
    { value: action, weight: 12 },
    { value: version, weight: 8 },
  ]
    .map((field) => ({
      value: normaliseSearch(field.value),
      weight: field.weight,
    }))
    .filter((field) => field.value);

  searchIndex.push({
    projectId: String(project.id),
    packageId: pkg ? String(pkg.id) : null,
    deliverableId: deliverable ? String(deliverable.id) : null,
    revisionId: revision ? String(revision.id) : null,
    fields,
    searchText: fields.map((field) => field.value).join(" "),
  });
}

function buildSearchIndex() {
  searchIndex = [];

  for (const project of appData?.projects || []) {
    const packages = project.packages || [];

    if (!packages.length) {
      addSearchIndexRecord({ project });
      continue;
    }

    for (const pkg of packages) {
      const deliverables = pkg.subitems || [];

      if (!deliverables.length) {
        addSearchIndexRecord({ project, pkg });
        continue;
      }

      for (const deliverable of deliverables) {
        const revisionRecord = revisionByDeliverableId.get(
          String(deliverable.id),
        );

        const revisions = revisionRecord?.subitems || [];

        if (!revisions.length) {
          addSearchIndexRecord({ project, pkg, deliverable });
          continue;
        }

        for (const revision of revisions) {
          addSearchIndexRecord({
            project,
            pkg,
            deliverable,
            revision,
          });
        }
      }
    }
  }
}

function scoreSearchRecord(record, query, tokens) {
  let score = 0;

  for (const token of tokens) {
    let tokenScore = 0;

    for (const field of record.fields) {
      tokenScore = Math.max(
        tokenScore,
        scoreTokenAgainstValue(token, field.value, field.weight),
      );
    }

    if (!tokenScore) {
      return 0;
    }

    score += tokenScore;
  }

  if (query && record.searchText.includes(query)) {
    score += 60;
  }

  return score;
}

function searchRecords(term) {
  const query = normaliseSearch(term);
  const tokens = getSearchTokens(query);

  if (!tokens.length) {
    return [];
  }

  return searchIndex
    .map((record) => ({
      record,
      score: scoreSearchRecord(record, query, tokens),
    }))
    .filter((result) => result.score > 0)
    .sort((a, b) => b.score - a.score);
}

function setHighestScore(map, id, score) {
  map.set(id, Math.max(map.get(id) || 0, score));
}

function buildSearchVisibility() {
  matchedProjectIds.clear();
  matchedPackageIds.clear();
  matchedDeliverableIds.clear();
  matchedRevisionIds.clear();

  searchScoreByProjectId.clear();
  searchScoreByPackageId.clear();
  searchScoreByDeliverableId.clear();

  for (const result of searchResults) {
    const { record, score } = result;

    matchedProjectIds.add(record.projectId);
    setHighestScore(searchScoreByProjectId, record.projectId, score);

    if (record.packageId) {
      matchedPackageIds.add(record.packageId);
      setHighestScore(searchScoreByPackageId, record.packageId, score);
    }

    if (record.deliverableId) {
      matchedDeliverableIds.add(record.deliverableId);
      setHighestScore(
        searchScoreByDeliverableId,
        record.deliverableId,
        score,
      );
    }

    if (record.revisionId) {
      matchedRevisionIds.add(record.revisionId);
    }
  }
}

function refreshSearchResults() {
  if (!searchTerm) {
    searchResults = [];
    buildSearchVisibility();
    return;
  }

  searchResults = searchRecords(searchTerm);
  buildSearchVisibility();
}

function runSearch(value) {
  searchTerm = normaliseSearch(value);
  refreshSearchResults();
}

function sortBySearchScore(items, scoreMap) {
  if (!searchTerm) {
    return items;
  }

  return [...items].sort(
    (a, b) =>
      (scoreMap.get(String(b.id)) || 0) -
      (scoreMap.get(String(a.id)) || 0),
  );
}

function rebuildDataIndexes() {
  revisionByDeliverableId = new Map();
  revisionSubitemById = new Map();

  for (const revisionRecord of appData?.revisions || []) {
    for (const column of revisionRecord.column_values || []) {
      for (const linkedItemId of column.linked_item_ids || []) {
        revisionByDeliverableId.set(String(linkedItemId), revisionRecord);
      }
    }

    for (const revision of revisionRecord.subitems || []) {
      revisionSubitemById.set(String(revision.id), revision);
    }
  }
}

function setAppData(data) {
  appData = data;
  rebuildDataIndexes();
  buildSearchIndex();
  refreshSearchResults();
}

function updateLocalRevisionColumn(revisionSubitemId, columnId, value) {
  const revision = revisionSubitemById.get(String(revisionSubitemId));

  if (!revision) {
    return;
  }

  const column = revision.column_values?.find(
    (item) => item.id === columnId,
  );

  if (column) {
    column.text = value || "";
  }
}
