/* Design Management — design-management-api.js
 * monday SDK and monitoring hook-up, CONFIG (board and column IDs), loading app data, creating deliverables.
 */
const monday = window.mondaySdk();
// One place for the monday.com API version; matches the n8n workflows (handover doc Section 9.1).
const API_VERSION = "2026-07";
// Error monitoring lives in js/monitoring.js (loaded first in the page head).
// If that file ever fails to load, these do-nothing stand-ins keep the app working.
const AM = window.AppMonitoring || {
  attach() {},
  wrapApiCall(p) { return p; },
  reportApiFailure(e) { return e; },
  reportLoadFailure() {},
  report() {},
};
AM.attach(monday);

// Every monday call goes through here, so failures (limits, refused changes,
// permissions, network) are reported once, where they happen. This app treats any
// "errors" reply as a failure, so this does the same.
async function mondayApi(query, options) {
  const res = await AM.wrapApiCall(monday.api(query, options));
  if (res && res.errors && res.errors.length) {
    throw AM.reportApiFailure(new Error(JSON.stringify(res.errors)));
  }
  return res;
}

const CONFIG = {
  projectsBoard: "5100469221",
  packagesBoard: "5100466592",
  packagesSubitemBoard: "5100466841",
  revisionsBoard: "5100466600",
  revisionsSubitemBoard: "5102512378",

  packageCategoryColumn: "dropdown_mm5bqa8j",
  projectPackagesRelation: "board_relation_mm5a7nn3",

  revisionDeliverableRelation: "board_relation_mm5ae5am",
  revisionVersionColumn: "dropdown_mm6krj3c",
  statusReceivedColumn: "color_mm6k5xec",
};

async function loadAppData() {
  const query = `
          query (
            $projectsBoard: [ID!]!,
            $revisionsBoard: [ID!]!
          ) {
            projectBoards: boards(ids: $projectsBoard) {
              items_page(limit: 100) {
                items {
                  id
                  name

                  column_values(ids: ["board_relation_mm5a7nn3"]) {
                    ... on BoardRelationValue {
                      linked_items {
                        id
                        name

                        subitems {
                          id
                          name

                          column_values(ids: ["dropdown_mm5bqa8j"]) {
                            id
                            text
                          }
                        }
                      }
                    }
                  }
                }
              }
            }

            revisionBoards: boards(ids: $revisionsBoard) {
              items_page(limit: 100) {
                items {
                  id
                  name

                  column_values(ids: ["board_relation_mm5ae5am"]) {
                    ... on BoardRelationValue {
                      linked_item_ids
                    }
                  }

                              subitems {
                    id
                    name

                    column_values(
                      ids: [
                        "text_mm6k63yk",
                        "date_mm6krfrv",
                        "color_mm6k5xec",
                        "color_mm6v5zh2",
                        "dropdown_mm6krj3c"
                      ]
                    ) {
                      id
                      text
                    }
                  }
                }
              }
            }
          }
        `;

  const response = await mondayApi(query, {
    apiVersion: API_VERSION,
    variables: {
      projectsBoard: [CONFIG.projectsBoard],
      revisionsBoard: [CONFIG.revisionsBoard],
    },
  });

  console.log("APP DATA RESPONSE:", response);

  if (response.errors) {
    throw new Error(JSON.stringify(response.errors, null, 2));
  }

  const projectItems = response.data.projectBoards[0].items_page.items;

  const revisions = response.data.revisionBoards[0].items_page.items;

  const projects = projectItems.map((project) => ({
    id: project.id,
    name: project.name,
    packages: project.column_values[0]?.linked_items || [],
  }));

  const limitWarnings = [];

  if (projectItems.length === 100) {
    limitWarnings.push(
      "The project query reached its 100-item limit; additional projects may not be shown.",
    );
  }

  if (revisions.length === 100) {
    limitWarnings.push(
      "The revisions query reached its 100-item limit; additional revisions may not be shown.",
    );
  }

  paginationWarning = limitWarnings.join(" ");

  return {
    projects,
    revisions,
  };
}

async function createDeliverable(packageId, name, category) {
  // STEP 1 — create the deliverable
  const createQuery = `
          mutation (
            $parentId: ID!,
            $name: String!
          ) {
            create_subitem(
              parent_item_id: $parentId,
              item_name: $name
            ) {
              id
              name
            }
          }
        `;

  const createResponse = await mondayApi(createQuery, {
    apiVersion: API_VERSION,
    variables: {
      parentId: packageId,
      name: name,
    },
  });

  const deliverable = createResponse.data.create_subitem;

  // STEP 2 — update Category separately
  const categoryQuery = `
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

  try {
    const categoryResponse = await mondayApi(categoryQuery, {
      apiVersion: API_VERSION,
      variables: {
        boardId: CONFIG.packagesSubitemBoard,
        itemId: deliverable.id,
        columnId: CONFIG.packageCategoryColumn,
        value: category,
      },
    });

    if (categoryResponse.errors) {
      throw new Error(JSON.stringify(categoryResponse.errors));
    }
  } catch (error) {
    const categoryError =
      error instanceof Error ? error : new Error(String(error));

    categoryError.partialDeliverable = deliverable;

    throw categoryError;
  }

  return deliverable;
}
