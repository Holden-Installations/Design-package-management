/* Design Management — design-management-app.js
 * Add-deliverable form, live sync, loading and error states, event wiring and start-up (init). Must load last.
 */
function findAddForm(packageId) {
  return Array.from(document.querySelectorAll("[data-add-form]")).find(
    (form) => form.dataset.packageId === String(packageId),
  );
}

function focusAddForm(packageId) {
  requestAnimationFrame(() => {
    const form = findAddForm(packageId);

    form?.querySelector('[name="deliverableName"]')?.focus();
  });
}

function setFormSaving(form, isSaving) {
  if (!form) {
    return;
  }

  const controls = form.querySelectorAll("input, select, button");

  controls.forEach((control) => {
    control.disabled = isSaving;
  });

  const submitButton = form.querySelector('button[type="submit"]');

  if (submitButton) {
    submitButton.textContent = isSaving ? "Adding…" : "Add";
  }
}

function clearFormErrors(form) {
  form
    ?.querySelectorAll(".field-error, .form-error")
    .forEach((element) => {
      element.textContent = "";
    });
}

function toggleAddDeliverable(packageId) {
  const id = String(packageId);

  if (openAddFormPackageIds.has(id)) {
    openAddFormPackageIds.delete(id);
    renderWorkspace();
    return;
  }

  openAddFormPackageIds.add(id);
  expandedPackageIds.add(id);

  renderWorkspace();
  focusAddForm(id);
}

function cancelAddDeliverable(packageId) {
  openAddFormPackageIds.delete(String(packageId));

  renderWorkspace();
}

function focusNewDeliverable(deliverableId) {
  requestAnimationFrame(() => {
    const target = Array.from(
      document.querySelectorAll("[data-deliverable-id]"),
    ).find(
      (element) =>
        element.dataset.deliverableId === String(deliverableId) &&
        element.classList.contains("deliverable-branch"),
    );

    if (!target) {
      return;
    }

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    target.scrollIntoView({
      block: "center",
      behavior: reducedMotion ? "auto" : "smooth",
    });

    window.setTimeout(() => {
      target.classList.remove("is-new");

      if (highlightDeliverableId === String(deliverableId)) {
        highlightDeliverableId = null;
      }
    }, 1800);
  });
}

async function submitDeliverable(packageId, form) {
  if (!form) {
    return;
  }

  clearFormErrors(form);

  const nameInput = form.querySelector('[name="deliverableName"]');

  const categoryInput = form.querySelector(
    '[name="deliverableCategory"]',
  );

  const name = nameInput.value.trim();
  const category = categoryInput.value;

  let valid = true;

  if (!name) {
    form.querySelector('[data-error-for="name"]').textContent =
      "Enter a deliverable name.";

    valid = false;
  }

  if (!category) {
    form.querySelector('[data-error-for="category"]').textContent =
      "Select a category.";

    valid = false;
  }

  if (!valid) {
    if (!name) {
      nameInput.focus();
    } else {
      categoryInput.focus();
    }

    return;
  }

  setFormSaving(form, true);
  saveInFlightCount += 1;

  try {
    const deliverable = await createDeliverable(
      packageId,
      name,
      category,
    );

    const freshData = await loadAppData();
    setAppData(freshData);

    expandedPackageIds.add(String(packageId));

    expandedDeliverableIds.add(String(deliverable.id));

    openAddFormPackageIds.delete(String(packageId));

    highlightDeliverableId = String(deliverable.id);

    renderWorkspace({
      preserveScroll: false,
    });

    focusNewDeliverable(deliverable.id);

    showToast("Deliverable added.", "success");
  } catch (error) {
    console.error("Failed to add deliverable:", error);

    if (error.partialDeliverable) {
      try {
        const freshData = await loadAppData();

        setAppData(freshData);

        expandedPackageIds.add(String(packageId));

        expandedDeliverableIds.add(String(error.partialDeliverable.id));

        openAddFormPackageIds.delete(String(packageId));

        highlightDeliverableId = String(error.partialDeliverable.id);

        renderWorkspace({
          preserveScroll: false,
        });

        focusNewDeliverable(error.partialDeliverable.id);
      } catch (refreshError) {
        console.error(
          "Could not refresh after partial deliverable creation:",
          refreshError,
        );
      }

      showToast(
        `"${name}" was created, but its category could not be saved. Update the category in monday.com or try again.`,
        "warning",
      );
    } else {
      const formError = form.querySelector("[data-form-error]");

      if (formError) {
        formError.textContent =
          "Could not add the deliverable. Try again.";
      }

      showToast("The deliverable could not be added.");
    }
  } finally {
    saveInFlightCount = Math.max(0, saveInFlightCount - 1);

    if (document.contains(form)) {
      setFormSaving(form, false);
    }
  }
}

async function syncFromMonday() {
  if (
    isSyncing ||
    saveInFlightCount > 0 ||
    document.visibilityState !== "visible"
  ) {
    return;
  }

  const activeElement = document.activeElement;

  if (
    activeElement &&
    ["INPUT", "SELECT", "TEXTAREA"].includes(activeElement.tagName)
  ) {
    return;
  }

  try {
    isSyncing = true;

    const freshData = await loadAppData();

    if (JSON.stringify(freshData) === JSON.stringify(appData)) {
      renderPaginationWarning();
      return;
    }

    setAppData(freshData);

    renderWorkspace();
  } catch (error) {
    console.error("Live sync failed:", error);
  } finally {
    isSyncing = false;
  }
}

function startLiveSync() {
  if (liveSyncStarted) {
    return;
  }

  liveSyncStarted = true;

  monday.listen("events", (response) => {
    const eventType = response.data?.type;

    if (
      eventType === "change_column_value" ||
      eventType === "change_column_values" ||
      eventType === "new_items"
    ) {
      syncFromMonday();
    }
  });

  window.setInterval(() => {
    syncFromMonday();
  }, 20000);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      syncFromMonday();
    }
  });
}

function renderLoadingState() {
  const notice = document.getElementById("appNotice");

  if (notice) {
    notice.hidden = true;
  }

  document.getElementById("packages").innerHTML = `
          <div class="skeleton-row" aria-hidden="true"></div>
          <div class="skeleton-row" aria-hidden="true"></div>
          <div class="skeleton-row" aria-hidden="true"></div>
          <div class="skeleton-row" aria-hidden="true"></div>
        `;
}

function renderErrorState() {
  document.getElementById("packages").innerHTML = `
          <section class="state-panel">
            <h2>Could not load Design Management</h2>
            <p>
              Check the connection and try loading the board again.
            </p>

            <button
              type="button"
              class="button-primary"
              data-action="retry"
            >
              Retry
            </button>
          </section>
        `;
}

function setupInteractions() {
  if (interactionsStarted) {
    return;
  }

  interactionsStarted = true;

  const searchInput = document.getElementById("hierarchySearch");

  searchInput?.addEventListener("input", (event) => {
    handleSearchInput(event.target.value);
  });

  searchInput?.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      clearSearch();
      searchInput.focus();
    }
  });

  document.addEventListener("click", (event) => {
    const control = event.target.closest("[data-action]");

    if (!control) {
      return;
    }

    const action = control.dataset.action;

    switch (action) {
      case "toggle-project":
        toggleProject(control.dataset.projectId);
        break;

      case "toggle-package":
        togglePackage(
          control.dataset.projectId,
          control.dataset.packageId,
        );
        break;

      case "toggle-deliverable":
        toggleDeliverable(
          control.dataset.projectId,
          control.dataset.packageId,
          control.dataset.deliverableId,
        );
        break;

      case "toggle-all":
        toggleAll();
        break;

      case "clear-search":
        clearSearch();
        searchInput?.focus();
        break;

      case "toggle-add":
        toggleAddDeliverable(control.dataset.packageId);
        break;

      case "cancel-add":
        cancelAddDeliverable(control.dataset.packageId);
        break;

      case "retry":
        init();
        break;
    }
  });

  document.addEventListener("change", (event) => {
    const select = event.target;

    if (select.matches('[data-action="change-status-received"]')) {
      updateStatusReceived(
        select.dataset.revisionId,
        select.value,
        select.dataset.deliverableId,
        select,
      );

      return;
    }

    if (select.matches('[data-action="change-action"]')) {
      updateInternalStatus(
        select.dataset.revisionId,
        select.value,
        select.dataset.deliverableId,
        select,
      );
    }
  });

  document.addEventListener("submit", (event) => {
    const form = event.target.closest("[data-add-form]");

    if (!form) {
      return;
    }

    event.preventDefault();

    submitDeliverable(form.dataset.packageId, form);
  });

  document.addEventListener("keydown", (event) => {
    const target = event.target;

    const isEditable =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      target?.isContentEditable;

    if (
      event.key === "/" &&
      !isEditable &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.preventDefault();
      searchInput?.focus();
      searchInput?.select();
    }
  });
}

async function init() {
  setupInteractions();
  renderLoadingState();

  try {
    const freshData = await loadAppData();

    setAppData(freshData);

    console.log("App Data:", appData);

    renderWorkspace({
      preserveScroll: false,
    });

    startLiveSync();
  } catch (error) {
    console.error("Error:", error);
    AM.reportLoadFailure(error, "Couldn't load Holden Design");
    renderErrorState();
  }
}

init();
