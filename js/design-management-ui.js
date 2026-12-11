/* Design Management — design-management-ui.js
 * Status controls, toasts, saving Status Received / Action, expand and collapse,
 * rendering projects, packages, deliverables and revision tables.
 */
function applyStatusClass(element, value) {
  if (!element) {
    return;
  }

  element.classList.remove(...STATUS_CLASSES);

  const statusClass = getStatusClass(value);

  if (statusClass) {
    element.classList.add(statusClass);
  }
}

function setControlTitle(selectElement, title) {
  if (!selectElement) {
    return;
  }

  selectElement.title = title;

  const wrapper = selectElement.closest(".status-control");

  if (wrapper) {
    wrapper.title = title;
  }
}

function syncRowControls(row) {
  if (!row) {
    return;
  }

  const version = row.dataset.version || "";
  const isSuperseded = version === "Superseded";

  const actionSelect = row.querySelector(".action-select");
  const statusSelect = row.querySelector(".status-received-select");

  const actionSaving = actionSelect?.dataset.saving === "true";

  const statusSaving = statusSelect?.dataset.saving === "true";

  if (actionSelect) {
    actionSelect.disabled = isSuperseded || actionSaving;

    setControlTitle(
      actionSelect,
      isSuperseded
        ? "Superseded revisions cannot be changed"
        : actionSaving
          ? "Saving change"
          : "Action",
    );
  }

  if (statusSelect) {
    const action = actionSelect?.value || "";

    const statusDisabled =
      isSuperseded || action !== "Issued" || actionSaving || statusSaving;

    statusSelect.disabled = statusDisabled;

    let title = "Status Received";

    if (isSuperseded) {
      title = "Superseded revisions cannot be changed";
    } else if (actionSaving) {
      title = "Wait for Action to finish saving";
    } else if (action !== "Issued") {
      title = "Available once Action is Issued";
    } else if (statusSaving) {
      title = "Saving change";
    }

    setControlTitle(statusSelect, title);
  }
}

function setSavingState(selectElement, isSaving) {
  if (!selectElement) {
    return;
  }

  selectElement.dataset.saving = isSaving ? "true" : "false";

  const wrapper = selectElement.closest(".status-control");

  const indicator = wrapper?.querySelector(".save-indicator");

  if (indicator) {
    indicator.classList.toggle("visible", isSaving);
  }

  syncRowControls(selectElement.closest("tr"));
}

function showToast(message, type = "error") {
  const toast = document.getElementById("toast");

  if (!toast) {
    return;
  }

  window.clearTimeout(toastTimer);

  toast.textContent = message;
  toast.className = `toast ${type} visible`;

  toastTimer = window.setTimeout(() => {
    toast.classList.remove("visible");
  }, 4000);
}

function renderPaginationWarning() {
  const notice = document.getElementById("appNotice");

  if (!notice) {
    return;
  }

  notice.textContent = paginationWarning;
  notice.hidden = !paginationWarning;
}

async function updateStatusReceived(
  revisionSubitemId,
  status,
  deliverableId,
  selectElement,
) {
  const query = `
          mutation (
            $boardId: ID!,
            $itemId: ID!,
            $columnId: String!,
            $value: String!
          ) {
            change_simple_column_value(
              board_id: $boardId,
              item_id: $itemId,
              column_id: $columnId,
              value: $value
            ) {
              id
            }
          }
        `;

  const previousValue = selectElement.dataset.currentValue || "";

  expandedDeliverableIds.add(String(deliverableId));

  selectElement.dataset.currentValue = status;

  updateLocalRevisionColumn(
    revisionSubitemId,
    CONFIG.statusReceivedColumn,
    status,
  );
  buildSearchIndex();
  refreshSearchResults();

  applyStatusClass(selectElement, status);

  saveInFlightCount += 1;
  setSavingState(selectElement, true);

  try {
    const response = await mondayApi(query, {
      apiVersion: API_VERSION,
      variables: {
        boardId: CONFIG.revisionsSubitemBoard,
        itemId: revisionSubitemId,
        columnId: CONFIG.statusReceivedColumn,
        value: status,
      },
    });

    if (response.errors) {
      throw new Error(JSON.stringify(response.errors));
    }
  } catch (error) {
    console.error("Failed to update Status Received:", error);

    selectElement.value = previousValue;
    selectElement.dataset.currentValue = previousValue;

    updateLocalRevisionColumn(
      revisionSubitemId,
      CONFIG.statusReceivedColumn,
      previousValue,
    );
    buildSearchIndex();
    refreshSearchResults();

    applyStatusClass(selectElement, previousValue);

    showToast(
      "Status Received was not saved. The previous value has been restored.",
    );
  } finally {
    saveInFlightCount = Math.max(0, saveInFlightCount - 1);

    setSavingState(selectElement, false);
  }
}

function handleSearchInput(value) {
  const clearButton = document.getElementById("clearSearchButton");

  if (clearButton) {
    clearButton.hidden = !value;
  }

  window.clearTimeout(searchTimer);

  searchTimer = window.setTimeout(() => {
    runSearch(value);
    renderWorkspace();
  }, 200);
}

function clearSearch() {
  window.clearTimeout(searchTimer);

  runSearch("");

  const searchInput = document.getElementById("hierarchySearch");

  if (searchInput) {
    searchInput.value = "";
  }

  const clearButton = document.getElementById("clearSearchButton");

  if (clearButton) {
    clearButton.hidden = true;
  }

  renderWorkspace();
}

function projectHasSearchMatch(project) {
  return !searchTerm || matchedProjectIds.has(String(project.id));
}

function getVisiblePackages(project) {
  const packages = project.packages || [];

  if (!searchTerm) {
    return packages;
  }

  return sortBySearchScore(
    packages.filter((pkg) => matchedPackageIds.has(String(pkg.id))),
    searchScoreByPackageId,
  );
}

function getVisibleDeliverables(project, pkg) {
  const deliverables = pkg.subitems || [];

  if (!searchTerm) {
    return deliverables;
  }

  return sortBySearchScore(
    deliverables.filter((deliverable) =>
      matchedDeliverableIds.has(String(deliverable.id)),
    ),
    searchScoreByDeliverableId,
  );
}

function countSearchResults() {
  return searchTerm ? searchResults.length : 0;
}

function areAllExpanded() {
  if (!appData?.projects?.length) {
    return false;
  }

  return appData.projects.every(
    (project) =>
      expandedProjectIds.has(String(project.id)) &&
      (project.packages || []).every(
        (pkg) =>
          expandedPackageIds.has(String(pkg.id)) &&
          (pkg.subitems || []).every((deliverable) =>
            expandedDeliverableIds.has(String(deliverable.id)),
          ),
      ),
  );
}

function updateToolbarState() {
  const toggle = document.getElementById("expandToggle");

  const results = document.getElementById("searchResults");

  if (toggle) {
    toggle.textContent = areAllExpanded() ? "Collapse all" : "Expand all";
  }

  if (results) {
    const count = countSearchResults();

    results.textContent = searchTerm
      ? `${count} ${count === 1 ? "result" : "results"}`
      : "";
  }
}

function expandAll() {
  expandedProjectIds.clear();
  expandedPackageIds.clear();
  expandedDeliverableIds.clear();

  for (const project of appData?.projects || []) {
    expandedProjectIds.add(String(project.id));

    for (const pkg of project.packages || []) {
      expandedPackageIds.add(String(pkg.id));

      for (const deliverable of pkg.subitems || []) {
        expandedDeliverableIds.add(String(deliverable.id));
      }
    }
  }

  renderWorkspace();
}

function collapseAll() {
  expandedProjectIds.clear();
  expandedPackageIds.clear();
  expandedDeliverableIds.clear();

  renderWorkspace();
}

function toggleAll() {
  if (areAllExpanded()) {
    collapseAll();
  } else {
    expandAll();
  }
}

function toggleProject(projectId) {
  const id = String(projectId);

  if (expandedProjectIds.has(id)) {
    expandedProjectIds.delete(id);
  } else {
    if (UI_SETTINGS.autoCollapseProjectSiblings) {
      expandedProjectIds.clear();
    }

    expandedProjectIds.add(id);
  }

  renderWorkspace();
}

function togglePackage(projectId, packageId) {
  const id = String(packageId);

  if (expandedPackageIds.has(id)) {
    expandedPackageIds.delete(id);
  } else {
    expandedPackageIds.add(id);
  }

  renderWorkspace();
}

function toggleDeliverable(projectId, packageId, deliverableId) {
  const id = String(deliverableId);

  if (expandedDeliverableIds.has(id)) {
    expandedDeliverableIds.delete(id);
  } else {
    expandedDeliverableIds.add(id);
  }

  renderWorkspace();
}

function restoreScrollPosition(scrollPosition) {
  if (scrollPosition === null) {
    return;
  }

  requestAnimationFrame(() => {
    window.scrollTo({
      top: scrollPosition,
      left: 0,
      behavior: "auto",
    });
  });
}

function renderWorkspace({ preserveScroll = true } = {}) {
  if (!appData) {
    return;
  }

  const scrollPosition = preserveScroll ? window.scrollY : null;

  updateToolbarState();
  renderPaginationWarning();

  const container = document.getElementById("packages");

  if (!appData.projects.length) {
    container.innerHTML = `
            <section class="state-panel">
              No projects yet.
            </section>
          `;

    restoreScrollPosition(scrollPosition);
    return;
  }

  const visibleProjects = searchTerm
    ? sortBySearchScore(
        appData.projects.filter(projectHasSearchMatch),
        searchScoreByProjectId,
      )
    : appData.projects;

  if (!visibleProjects.length) {
    container.innerHTML = `
            <section class="state-panel">
              No matching projects, packages or deliverables.
            </section>
          `;

    restoreScrollPosition(scrollPosition);
    return;
  }

  container.innerHTML = visibleProjects
    .map((project) => {
      const projectId = String(project.id);
      const projectPanelId = `project-panel-${domId(projectId)}`;

      const projectOpen =
        expandedProjectIds.has(projectId) ||
        Boolean(searchTerm && projectHasSearchMatch(project));

      return `
              <section
                class="hierarchy-project ${projectOpen ? "is-open" : ""}"
                data-project-id="${escapeHtml(projectId)}"
              >
                <button
                  type="button"
                  class="tree-row project-row"
                  data-action="toggle-project"
                  data-project-id="${escapeHtml(projectId)}"
                  aria-expanded="${projectOpen}"
                  aria-controls="${projectPanelId}"
                >
                  <span class="item-main">
                    <span
                      class="hierarchy-chevron ${projectOpen ? "open" : ""}"
                      aria-hidden="true"
                    >▶</span>

                    <span class="item-name">
                      ${highlightMatch(project.name)}
                    </span>
                  </span>

                  <span class="item-meta">
                    ${(project.packages || []).length}
                    ${
                      (project.packages || []).length === 1
                        ? "Package"
                        : "Packages"
                    }
                  </span>
                </button>

                ${
                  projectOpen
                    ? `
                      <div id="${projectPanelId}">
                        ${renderProjectPackages(project)}
                      </div>
                    `
                    : ""
                }
              </section>
            `;
    })
    .join("");

  restoreScrollPosition(scrollPosition);
}

function renderProjectPackages(project) {
  const visiblePackages = getVisiblePackages(project);

  if (!visiblePackages.length) {
    return `
            <div class="hierarchy-children">
              <div class="hierarchy-empty">
                ${searchTerm ? "No matching packages." : "No packages yet."}
              </div>
            </div>
          `;
  }

  return `
          <div class="hierarchy-children">
            <div class="hierarchy-section-title">
              Packages
            </div>

            ${visiblePackages
              .map((pkg) => {
                const packageId = String(pkg.id);
                const packagePanelId = `package-panel-${domId(packageId)}`;
                const addFormId = `add-form-${domId(packageId)}`;

                const packageHasSearchMatch =
                  searchTerm && matchedPackageIds.has(packageId);

                const packageOpen =
                  expandedPackageIds.has(packageId) ||
                  Boolean(packageHasSearchMatch);

                const addFormOpen = openAddFormPackageIds.has(packageId);

                return `
                  <div
                    class="hierarchy-package-branch ${
                      packageOpen ? "is-open" : ""
                    }"
                    data-package-id="${escapeHtml(packageId)}"
                  >
                    <div class="hierarchy-package-row-shell">
                      <button
                        type="button"
                        class="tree-row package-row"
                        data-action="toggle-package"
                        data-project-id="${escapeHtml(project.id)}"
                        data-package-id="${escapeHtml(packageId)}"
                        aria-expanded="${packageOpen}"
                        aria-controls="${packagePanelId}"
                      >
                        <span class="item-main">
                          <span
                            class="hierarchy-chevron ${
                              packageOpen ? "open" : ""
                            }"
                            aria-hidden="true"
                          >▶</span>

                          <span class="item-name">
                            ${highlightMatch(pkg.name)}
                          </span>
                        </span>

                        <span class="item-meta">
                          ${(pkg.subitems || []).length}
                          ${
                            (pkg.subitems || []).length === 1
                              ? "Deliverable"
                              : "Deliverables"
                          }
                        </span>
                      </button>

                      ${
                        packageOpen
                          ? `
                            <button
                              type="button"
                              class="inline-add-toggle"
                              data-action="toggle-add"
                              data-package-id="${escapeHtml(packageId)}"
                              aria-expanded="${addFormOpen}"
                              aria-controls="${addFormId}"
                            >
                              + Add
                            </button>
                          `
                          : ""
                      }
                    </div>

                    ${
                      packageOpen
                        ? `
                          <div id="${packagePanelId}">
                            ${renderPackageDeliverables(project, pkg)}
                          </div>
                        `
                        : ""
                    }
                  </div>
                `;
              })
              .join("")}
          </div>
        `;
}

function renderAddDeliverableForm(packageId) {
  const safePackageId = escapeHtml(packageId);
  const idSuffix = domId(packageId);

  return `
          <form
            id="add-form-${idSuffix}"
            class="inline-add-deliverable"
            data-add-form
            data-package-id="${safePackageId}"
            novalidate
          >
            <div class="form-field">
              <label
                class="sr-only"
                for="deliverable-name-${idSuffix}"
              >
                Deliverable name
              </label>

              <input
                id="deliverable-name-${idSuffix}"
                name="deliverableName"
                type="text"
                placeholder="Deliverable name"
                autocomplete="off"
                aria-describedby="deliverable-name-error-${idSuffix}"
              />

              <div
                id="deliverable-name-error-${idSuffix}"
                class="field-error"
                data-error-for="name"
                aria-live="polite"
              ></div>
            </div>

            <div class="form-field">
              <label
                class="sr-only"
                for="deliverable-category-${idSuffix}"
              >
                Category
              </label>

              <select
                id="deliverable-category-${idSuffix}"
                name="deliverableCategory"
                aria-describedby="deliverable-category-error-${idSuffix}"
              >
                <option value="">Category</option>
                <option value="Drawing">Drawing</option>
                <option value="Calculation">Calculation</option>
                <option value="Sketches">Sketches</option>
                <option value="Tech Sub">Tech Sub</option>
                <option value="Call-Off">Call-Off</option>
              </select>

              <div
                id="deliverable-category-error-${idSuffix}"
                class="field-error"
                data-error-for="category"
                aria-live="polite"
              ></div>
            </div>

            <button
              class="button-primary"
              type="submit"
            >
              Add
            </button>

            <button
              class="button-secondary"
              type="button"
              data-action="cancel-add"
              data-package-id="${safePackageId}"
            >
              Cancel
            </button>

            <div
              class="form-error"
              data-form-error
              aria-live="polite"
            ></div>
          </form>
        `;
}

function renderPackageDeliverables(project, pkg) {
  const packageId = String(pkg.id);
  const visibleDeliverables = getVisibleDeliverables(project, pkg);

  return `
          <div class="hierarchy-package-content">
            ${
              openAddFormPackageIds.has(packageId)
                ? renderAddDeliverableForm(packageId)
                : ""
            }

            <div class="hierarchy-section-title">
              Deliverables
            </div>

            <div class="hierarchy-deliverables">
              ${
                visibleDeliverables.length
                  ? visibleDeliverables
                      .map((deliverable) => {
                        const deliverableId = String(deliverable.id);

                        const revisionPanelId = `revision-panel-${domId(
                          deliverableId,
                        )}`;

                        const deliverableOpen =
                          expandedDeliverableIds.has(deliverableId) ||
                          Boolean(
                            searchTerm &&
                            matchedDeliverableIds.has(deliverableId),
                          );

                        const category =
                          deliverable.column_values?.find(
                            (column) =>
                              column.id === CONFIG.packageCategoryColumn,
                          )?.text || "—";

                        const isNew = highlightDeliverableId === deliverableId;

                        return `
                          <div
                            class="deliverable-branch ${
                              deliverableOpen ? "is-open" : ""
                            } ${isNew ? "is-new" : ""}"
                            data-deliverable-id="${escapeHtml(deliverableId)}"
                          >
                            <button
                              type="button"
                              class="tree-row deliverable-row"
                              data-action="toggle-deliverable"
                              data-project-id="${escapeHtml(project.id)}"
                              data-package-id="${escapeHtml(pkg.id)}"
                              data-deliverable-id="${escapeHtml(deliverableId)}"
                              aria-expanded="${deliverableOpen}"
                              aria-controls="${revisionPanelId}"
                            >
                              <span class="deliverable-main">
                                <span
                                  class="hierarchy-chevron ${
                                    deliverableOpen ? "open" : ""
                                  }"
                                  aria-hidden="true"
                                >▶</span>

                                <span class="deliverable-name">
                                  ${highlightMatch(deliverable.name)}
                                </span>
                              </span>

                              <span class="deliverable-right">
                                <span class="deliverable-type">
                                  ${highlightMatch(category)}
                                </span>
                              </span>
                            </button>

                            ${
                              deliverableOpen
                                ? `
                                  <div
                                    id="${revisionPanelId}"
                                    class="revision-inline"
                                  >
                                    ${renderRevisionSection(deliverableId)}
                                  </div>
                                `
                                : ""
                            }
                          </div>
                        `;
                      })
                      .join("")
                  : `
                    <div class="hierarchy-empty">
                      ${
                        !(pkg.subitems || []).length
                          ? "No deliverables yet."
                          : searchTerm
                            ? "No matching deliverables."
                            : "No deliverables yet."
                      }
                    </div>
                  `
              }
            </div>
          </div>
        `;
}

async function updateInternalStatus(
  revisionSubitemId,
  status,
  deliverableId,
  selectElement,
) {
  const query = `
                mutation (
                  $boardId: ID!,
                  $itemId: ID!,
                  $columnId: String!,
                  $value: String!
                ) {
                  change_simple_column_value(
                    board_id: $boardId,
                    item_id: $itemId,
                    column_id: $columnId,
                    value: $value
                  ) {
                    id
                  }
                }
              `;

  const previousValue = selectElement.dataset.currentValue || "";

  expandedDeliverableIds.add(String(deliverableId));

  selectElement.dataset.currentValue = status;

  updateLocalRevisionColumn(revisionSubitemId, "color_mm6v5zh2", status);
  buildSearchIndex();
  refreshSearchResults();

  applyStatusClass(selectElement, status);
  syncRowControls(selectElement.closest("tr"));

  saveInFlightCount += 1;
  setSavingState(selectElement, true);

  try {
    const response = await mondayApi(query, {
      apiVersion: API_VERSION,
      variables: {
        boardId: CONFIG.revisionsSubitemBoard,
        itemId: revisionSubitemId,
        columnId: "color_mm6v5zh2",
        value: status,
      },
    });

    if (response.errors) {
      throw new Error(JSON.stringify(response.errors));
    }
  } catch (error) {
    console.error("Failed to update Internal Status:", error);

    selectElement.value = previousValue;
    selectElement.dataset.currentValue = previousValue;

    updateLocalRevisionColumn(
      revisionSubitemId,
      "color_mm6v5zh2",
      previousValue,
    );
    buildSearchIndex();
    refreshSearchResults();

    applyStatusClass(selectElement, previousValue);

    syncRowControls(selectElement.closest("tr"));

    showToast(
      "Action was not saved. The previous value has been restored.",
    );
  } finally {
    saveInFlightCount = Math.max(0, saveInFlightCount - 1);

    setSavingState(selectElement, false);
  }
}

function getStatusClass(value) {
  switch (value) {
    case "A":
      return "status-green";

    case "B":
      return "status-amber";

    case "C":
    case "Not Approved(Internally)":
      return "status-red";

    case "Issued":
      return "status-blue";

    case "Ready for Issue":
      return "status-teal";

    case "Draft":
      return "status-draft";

    case "Sent for Internal Review":
      return "status-slate";

    case "Void":
      return "status-muted";

    default:
      return "";
  }
}

function formatDate(value) {
  if (!value || value === "—") {
    return "—";
  }

  const datePart = value.split(" ")[0];
  const [year, month, day] = datePart.split("-").map(Number);

  if (!year || !month || !day) {
    return value;
  }

  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(year, month - 1, day));
}

function renderRevisionSection(deliverableId) {
  if (!deliverableId) {
    return "";
  }

  const revisionRecord = revisionByDeliverableId.get(
    String(deliverableId),
  );

  const visibleRevisions = revisionRecord?.subitems?.length
    ? searchTerm
      ? revisionRecord.subitems.filter((revision) =>
          matchedRevisionIds.has(String(revision.id)),
        )
      : revisionRecord.subitems
    : [];

  return `
          <div class="revision-inline-title">
            Revisions
          </div>

          ${
            visibleRevisions.length
              ? `
                <div class="revision-table-wrap">
                  <table class="revision-table">
                    <thead>
                      <tr>
                        <th>Revision</th>
                        <th>Date Issued</th>
                        <th>Status Received</th>
                        <th>Action</th>
                      </tr>
                    </thead>

                    <tbody>
                      ${[...visibleRevisions]
                        .reverse()
                        .map((revision) => {
                          const revisionCode =
                            revision.column_values.find(
                              (column) => column.id === "text_mm6k63yk",
                            )?.text || "—";

                          const dateIssued =
                            revision.column_values.find(
                              (column) => column.id === "date_mm6krfrv",
                            )?.text || "—";

                          const statusReceived =
                            revision.column_values.find(
                              (column) => column.id === "color_mm6k5xec",
                            )?.text || "—";

                          const action =
                            revision.column_values.find(
                              (column) => column.id === "color_mm6v5zh2",
                            )?.text || "—";

                          const version =
                            revision.column_values.find(
                              (column) => column.id === "dropdown_mm6krj3c",
                            )?.text || "";

                          const statusValue =
                            statusReceived === "—" ? "" : statusReceived;

                          const actionValue = action === "—" ? "" : action;

                          const isSuperseded = version === "Superseded";

                          const statusDisabled =
                            action !== "Issued" || isSuperseded;

                          const statusTitle = isSuperseded
                            ? "Superseded revisions cannot be changed"
                            : action !== "Issued"
                              ? "Available once Action is Issued"
                              : "Status Received";

                          const actionTitle = isSuperseded
                            ? "Superseded revisions cannot be changed"
                            : "Action";

                          const rowClass =
                            version === "Current"
                              ? "revision-row-current"
                              : isSuperseded
                                ? "revision-row-superseded"
                                : "";

                          return `
                            <tr
                              class="${rowClass}"
                              data-version="${escapeHtml(version)}"
                              data-revision-id="${escapeHtml(revision.id)}"
                            >
                              <td
                                class="revision-code-cell"
                                data-label="Revision"
                              >
                                <span class="revision-code">
                                  ${highlightMatch(revisionCode)}
                                </span>

                                ${
                                  version === "Current"
                                    ? `
                                      <span class="current-badge">
                                        Current
                                      </span>
                                    `
                                    : isSuperseded
                                      ? `
                                        <span class="superseded-badge">
                                          Superseded
                                        </span>
                                      `
                                      : ""
                                }
                              </td>

                              <td data-label="Date Issued">
                                ${highlightMatch(formatDate(dateIssued))}
                              </td>

                              <td
                                class="status-cell"
                                data-label="Status Received"
                              >
                                <span
                                  class="status-control"
                                  title="${escapeHtml(statusTitle)}"
                                >
                                  <select
                                    class="status-received-select ${getStatusClass(
                                      statusReceived,
                                    )} ${
                                      valueMatchesSearch(statusReceived)
                                        ? "search-field-match"
                                        : ""
                                    }"
                                    data-action="change-status-received"
                                    data-revision-id="${escapeHtml(
                                      revision.id,
                                    )}"
                                    data-deliverable-id="${escapeHtml(
                                      deliverableId,
                                    )}"
                                    data-current-value="${escapeHtml(
                                      statusValue,
                                    )}"
                                    data-saving="false"
                                    aria-label="Status Received"
                                    title="${escapeHtml(statusTitle)}"
                                    ${statusDisabled ? "disabled" : ""}
                                  >
                                    <option
                                      value=""
                                      ${
                                        statusReceived === "—" ? "selected" : ""
                                      }
                                    >
                                      —
                                    </option>

                                    <option
                                      value="A"
                                      ${
                                        statusReceived === "A" ? "selected" : ""
                                      }
                                    >
                                      A
                                    </option>

                                    <option
                                      value="B"
                                      ${
                                        statusReceived === "B" ? "selected" : ""
                                      }
                                    >
                                      B
                                    </option>

                                    <option
                                      value="C"
                                      ${
                                        statusReceived === "C" ? "selected" : ""
                                      }
                                    >
                                      C
                                    </option>

                                    <option
                                      value="Void"
                                      ${
                                        statusReceived === "Void"
                                          ? "selected"
                                          : ""
                                      }
                                    >
                                      Void
                                    </option>
                                  </select>

                                  <span
                                    class="save-indicator"
                                    aria-live="polite"
                                  >
                                    <span
                                      class="save-spinner"
                                      aria-hidden="true"
                                    ></span>
                                    <span>Saving…</span>
                                  </span>
                                </span>
                              </td>

                              <td
                                class="status-cell"
                                data-label="Action"
                              >
                                <span
                                  class="status-control"
                                  title="${escapeHtml(actionTitle)}"
                                >
                                  <select
                                    class="action-select ${getStatusClass(
                                      action,
                                    )} ${
                                      valueMatchesSearch(action)
                                        ? "search-field-match"
                                        : ""
                                    }"
                                    data-action="change-action"
                                    data-revision-id="${escapeHtml(
                                      revision.id,
                                    )}"
                                    data-deliverable-id="${escapeHtml(
                                      deliverableId,
                                    )}"
                                    data-current-value="${escapeHtml(
                                      actionValue,
                                    )}"
                                    data-saving="false"
                                    aria-label="Action"
                                    title="${escapeHtml(actionTitle)}"
                                    ${isSuperseded ? "disabled" : ""}
                                  >
                                    <option
                                      value=""
                                      ${action === "—" ? "selected" : ""}
                                    >
                                      —
                                    </option>

                                    <option
                                      value="Draft"
                                      ${action === "Draft" ? "selected" : ""}
                                    >
                                      Draft
                                    </option>

                                    <option
                                      value="Sent for Internal Review"
                                      ${
                                        action === "Sent for Internal Review"
                                          ? "selected"
                                          : ""
                                      }
                                    >
                                      Sent for Internal Review
                                    </option>

                                    <option
                                      value="Ready for Issue"
                                      ${
                                        action === "Ready for Issue"
                                          ? "selected"
                                          : ""
                                      }
                                    >
                                      Ready for Issue
                                    </option>

                                    <option
                                      value="Not Approved(Internally)"
                                      ${
                                        action === "Not Approved(Internally)"
                                          ? "selected"
                                          : ""
                                      }
                                    >
                                      Not Approved(Internally)
                                    </option>

                                    <option
                                      value="Issued"
                                      ${action === "Issued" ? "selected" : ""}
                                    >
                                      Issued
                                    </option>
                                  </select>

                                  <span
                                    class="save-indicator"
                                    aria-live="polite"
                                  >
                                    <span
                                      class="save-spinner"
                                      aria-hidden="true"
                                    ></span>
                                    <span>Saving…</span>
                                  </span>
                                </span>
                              </td>
                            </tr>
                          `;
                        })
                        .join("")}
                    </tbody>
                  </table>
                </div>
              `
              : `
                <div class="hierarchy-empty">
                  ${searchTerm ? "No matching revisions." : "No revisions found."}
                </div>
              `
          }
        `;
}
