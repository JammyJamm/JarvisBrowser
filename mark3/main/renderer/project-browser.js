import { onAuthStateChanged } from "firebase/auth";
import {
  createProject,
  deleteProjectDocument,
  downloadProjectDocument,
  isProjectFirebaseConfigured,
  listProjectDocuments,
  listUserProjects,
  loginProjectUser,
  logoutProjectUser,
  projectAuth,
  registerProjectUser,
  renameProjectDocument,
  uploadProjectDocument,
} from "../../database/projectDocumentsService.js";
import {
  getProjectFileExtension,
  validateProjectFile,
} from "../../database/projectDocumentValidation.js";

(() => {
  const projectAuthForm = document.getElementById("projectAuthForm");
  if (!projectAuthForm) return;

  const state = {
    user: null,
    projects: [],
    selectedProject: null,
    documents: [],
    folder: "All files",
    authMode: "sign-in",
    previewUrl: "",
  };

  const elements = {
    status: document.getElementById("projectBrowserStatus"),
    authError: document.getElementById("projectAuthError"),
    authHeading: document.getElementById("projectAuthHeading"),
    authSubmit: document.getElementById("projectAuthSubmit"),
    authModeToggle: document.getElementById("projectAuthModeToggle"),
    accountPanel: document.getElementById("projectAccountPanel"),
    accountEmail: document.getElementById("projectAccountEmail"),
    projectList: document.getElementById("projectList"),
    projectDocumentsPanel: document.getElementById("projectDocumentsPanel"),
    selectedProjectName: document.getElementById("selectedProjectName"),
    emptyState: document.getElementById("projectEmptyState"),
    fileInput: document.getElementById("projectFileInput"),
    uploadButton: document.getElementById("projectUploadButton"),
    dropZone: document.getElementById("projectDropZone"),
    progress: document.getElementById("projectUploadProgress"),
    documentSearch: document.getElementById("projectDocumentSearch"),
    documentFilter: document.getElementById("projectDocumentFilter"),
    documentSort: document.getElementById("projectDocumentSort"),
    documentList: document.getElementById("projectDocumentList"),
    fileCount: document.getElementById("projectFileCount"),
  };

  function setStatus(message, kind = "") {
    elements.status.textContent = message;
    elements.status.dataset.state = kind;
  }

  function setAuthError(message) {
    elements.authError.textContent = message;
  }

  function showError(error, prefix = "Unable to complete this action") {
    console.error(`[Project Browser] ${prefix}:`, error);
    setStatus(`${prefix}: ${error.message || String(error)}`, "error");
  }

  function safeText(tagName, className, value) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    element.textContent = value;
    return element;
  }

  function formatFileSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function fileDate(documentRecord) {
    const uploadedAt = documentRecord.uploadedAt;
    const date = uploadedAt?.toDate ? uploadedAt.toDate() : new Date(uploadedAt);
    return Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleDateString();
  }

  function timestampMillis(value) {
    if (value?.toMillis) return value.toMillis();
    const parsed = Date.parse(value || "");
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function typeForDocument(documentRecord) {
    const extension = getProjectFileExtension(documentRecord.fileName);
    if (documentRecord.folderName === "PDFs") return "pdf";
    if (documentRecord.folderName === "Images") return "image";
    if (documentRecord.folderName === "Reports") return "office";
    return extension === "dwg" || extension === "dxf" || extension === "svg"
      ? "drawing"
      : "other";
  }

  function fileIcon(documentRecord) {
    const type = typeForDocument(documentRecord);
    if (type === "image") return "image";
    if (type === "drawing") return "edit-3";
    if (type === "pdf") return "file-text";
    if (type === "office") return "clipboard";
    return "file";
  }

  function filteredDocuments() {
    const search = elements.documentSearch.value.trim().toLocaleLowerCase();
    const type = elements.documentFilter.value;
    const filtered = state.documents.filter((documentRecord) => {
      if (state.folder !== "All files" && documentRecord.folderName !== state.folder) return false;
      if (search && !documentRecord.fileName.toLocaleLowerCase().includes(search)) return false;
      if (type !== "all" && typeForDocument(documentRecord) !== type) return false;
      return true;
    });

    const sort = elements.documentSort.value;
    filtered.sort((left, right) => {
      if (sort === "name-asc") return left.fileName.localeCompare(right.fileName);
      if (sort === "name-desc") return right.fileName.localeCompare(left.fileName);
      const leftTime = timestampMillis(left.uploadedAt);
      const rightTime = timestampMillis(right.uploadedAt);
      return sort === "date-asc" ? leftTime - rightTime : rightTime - leftTime;
    });
    return filtered;
  }

  function renderDocuments() {
    elements.fileCount.textContent = String(state.documents.length);
    elements.documentList.replaceChildren();
    const documents = filteredDocuments();
    if (!documents.length) {
      const message = state.documents.length
        ? "No documents match these filters."
        : "No documents in this project yet. Upload files or drop them here.";
      elements.documentList.append(safeText("p", "project-no-documents", message));
      return;
    }

    for (const documentRecord of documents) {
      const row = document.createElement("article");
      row.className = "project-document-row";
      row.setAttribute("role", "listitem");
      const icon = document.createElement("span");
      icon.className = "project-document-icon feather-icon";
      icon.dataset.feather = fileIcon(documentRecord);
      icon.style.setProperty("--feather-mask", `url("./icon/${icon.dataset.feather}.svg")`);
      icon.setAttribute("aria-hidden", "true");
      const info = document.createElement("div");
      info.className = "project-document-info";
      info.append(
        safeText("strong", "project-document-name", documentRecord.fileName),
        safeText(
          "span",
          "project-document-meta",
          `${documentRecord.folderName} · ${formatFileSize(documentRecord.fileSize)} · ${fileDate(documentRecord)}`,
        ),
      );
      const actions = document.createElement("div");
      actions.className = "project-document-actions";
      const previewable = ["pdf", "image"].includes(typeForDocument(documentRecord));
      if (previewable) {
        const preview = safeText("button", "project-file-action", "Preview");
        preview.type = "button";
        preview.dataset.documentAction = "preview";
        preview.dataset.fileId = documentRecord.fileId;
        actions.append(preview);
      }
      for (const [action, label] of [["download", "Download"], ["rename", "Rename"], ["delete", "Delete"]]) {
        const button = safeText("button", "project-file-action", label);
        button.type = "button";
        button.dataset.documentAction = action;
        button.dataset.fileId = documentRecord.fileId;
        if (action === "delete") button.classList.add("is-danger");
        actions.append(button);
      }
      row.append(icon, info, actions);
      elements.documentList.append(row);
    }
  }

  function renderProjects() {
    elements.projectList.replaceChildren();
    if (!state.projects.length) {
      elements.projectList.append(
        safeText("p", "project-list-empty", "Create a project to start organizing files."),
      );
      return;
    }
    for (const project of state.projects) {
      const button = safeText("button", "project-list-item", project.name);
      button.type = "button";
      button.dataset.projectId = project.id;
      button.setAttribute("role", "listitem");
      button.classList.toggle("active", project.id === state.selectedProject?.id);
      elements.projectList.append(button);
    }
  }

  async function loadDocuments() {
    if (!state.selectedProject) return;
    elements.documentList.replaceChildren(safeText("p", "project-no-documents", "Loading documents…"));
    try {
      state.documents = await listProjectDocuments(state.selectedProject.id);
      renderDocuments();
    } catch (error) {
      showError(error, "Unable to load project documents");
      elements.documentList.replaceChildren(
        safeText("p", "project-no-documents project-error-copy", error.message),
      );
    }
  }

  async function loadProjects() {
    if (!state.user) return;
    state.projects = await listUserProjects(state.user.uid);
    if (state.selectedProject && !state.projects.some((project) => project.id === state.selectedProject.id)) {
      state.selectedProject = null;
      state.documents = [];
    }
    renderProjects();
    if (state.selectedProject) {
      elements.selectedProjectName.textContent = state.selectedProject.name;
      await loadDocuments();
    }
    updateProjectVisibility();
  }

  function updateProjectVisibility() {
    const signedIn = Boolean(state.user);
    const hasProject = Boolean(state.selectedProject);
    projectAuthForm.hidden = signedIn;
    elements.accountPanel.hidden = !signedIn;
    elements.projectDocumentsPanel.hidden = !signedIn || !hasProject;
    elements.emptyState.hidden = hasProject;
    elements.uploadButton.disabled = !hasProject;
    if (!signedIn) {
      elements.emptyState.querySelector("h3").textContent = "Sign in to browse projects";
      elements.emptyState.querySelector("p").textContent =
        "Your documents are stored in Firebase and only shown after you authenticate.";
    } else {
      elements.emptyState.querySelector("h3").textContent = "Choose or create a project";
      elements.emptyState.querySelector("p").textContent =
        "Project documents stay organized in folders and are only available to authorized project members.";
    }
  }

  async function selectProject(project) {
    state.selectedProject = project;
    state.documents = [];
    state.folder = "All files";
    elements.documentSearch.value = "";
    document.querySelectorAll("[data-project-folder]").forEach((button) => {
      button.classList.toggle("active", button.dataset.projectFolder === state.folder);
    });
    elements.selectedProjectName.textContent = project.name;
    renderProjects();
    updateProjectVisibility();
    await loadDocuments();
  }

  function makeUploadProgress(file) {
    const item = document.createElement("div");
    item.className = "project-upload-item";
    const label = safeText("span", "project-upload-name", file.name);
    const detail = safeText("span", "project-upload-detail", "Preparing…");
    const progress = document.createElement("progress");
    progress.max = 100;
    progress.value = 0;
    item.append(label, detail, progress);
    elements.progress.prepend(item);
    return { item, detail, progress };
  }

  async function uploadFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length || !state.user || !state.selectedProject) return;
    let completed = 0;
    const failures = [];
    for (const file of files) {
      const progress = makeUploadProgress(file);
      try {
        validateProjectFile(file);
        progress.detail.textContent = "Uploading… 0%";
        await uploadProjectDocument(
          state.selectedProject.id,
          state.user,
          file,
          ({ percent }) => {
            progress.progress.value = percent;
            progress.detail.textContent = `Uploading… ${percent}%`;
          },
        );
        progress.item.classList.add("is-complete");
        progress.progress.value = 100;
        progress.detail.textContent = "Uploaded";
        completed += 1;
      } catch (error) {
        progress.item.classList.add("has-error");
        progress.detail.textContent = error.message || "Upload failed";
        failures.push(`${file.name}: ${error.message || String(error)}`);
        console.error(`[Project Browser] Upload failed for ${file.name}:`, error);
      }
    }
    await loadDocuments();
    if (failures.length) {
      setStatus(`${completed} uploaded; ${failures.length} failed. ${failures.join(" · ")}`, "error");
    } else {
      setStatus(`${completed} ${completed === 1 ? "file" : "files"} uploaded successfully.`, "success");
    }
  }

  function closePreview() {
    const dialog = document.getElementById("projectFilePreview");
    if (dialog.open) dialog.close();
    document.getElementById("projectPreviewImage").hidden = true;
    document.getElementById("projectPreviewPdf").hidden = true;
    document.getElementById("projectPreviewImage").removeAttribute("src");
    document.getElementById("projectPreviewPdf").removeAttribute("src");
    if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
    state.previewUrl = "";
  }

  async function previewDocument(documentRecord) {
    const dialog = document.getElementById("projectFilePreview");
    const image = document.getElementById("projectPreviewImage");
    const pdf = document.getElementById("projectPreviewPdf");
    try {
      setStatus(`Loading ${documentRecord.fileName} securely…`);
      const bytes = await downloadProjectDocument(state.selectedProject.id, documentRecord);
      const blob = new Blob([bytes], { type: documentRecord.fileType });
      state.previewUrl = URL.createObjectURL(blob);
      document.getElementById("projectPreviewTitle").textContent = documentRecord.fileName;
      if (typeForDocument(documentRecord) === "image") {
        image.src = state.previewUrl;
        image.alt = documentRecord.fileName;
        image.hidden = false;
      } else {
        pdf.src = state.previewUrl;
        pdf.hidden = false;
      }
      dialog.showModal();
      setStatus("");
    } catch (error) {
      showError(error, "Unable to preview document");
    }
  }

  async function downloadDocument(documentRecord) {
    try {
      setStatus(`Preparing ${documentRecord.fileName}…`);
      const bytes = await downloadProjectDocument(state.selectedProject.id, documentRecord);
      const url = URL.createObjectURL(new Blob([bytes], { type: documentRecord.fileType }));
      const link = document.createElement("a");
      link.href = url;
      link.download = documentRecord.fileName;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus(`${documentRecord.fileName} downloaded.`, "success");
    } catch (error) {
      showError(error, "Unable to download document");
    }
  }

  projectAuthForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setAuthError("");
    const email = document.getElementById("projectAuthEmail").value;
    const password = document.getElementById("projectAuthPassword").value;
    elements.authSubmit.disabled = true;
    try {
      if (state.authMode === "sign-up") await registerProjectUser(email, password);
      else await loginProjectUser(email, password);
    } catch (error) {
      console.error("[Project Browser] Authentication failed:", error);
      setAuthError(error.message || "Authentication failed.");
    } finally {
      elements.authSubmit.disabled = false;
    }
  });

  elements.authModeToggle.addEventListener("click", () => {
    state.authMode = state.authMode === "sign-in" ? "sign-up" : "sign-in";
    const signingUp = state.authMode === "sign-up";
    elements.authHeading.textContent = signingUp ? "Create your account" : "Sign in to your projects";
    elements.authSubmit.textContent = signingUp ? "Create account" : "Sign in";
    elements.authModeToggle.textContent = signingUp ? "Already have an account? Sign in" : "Create a new account";
    document.getElementById("projectAuthPassword").autocomplete = signingUp ? "new-password" : "current-password";
    setAuthError("");
  });

  document.getElementById("projectSignOut").addEventListener("click", async () => {
    try {
      await logoutProjectUser();
      setStatus("Signed out.", "success");
    } catch (error) {
      showError(error, "Unable to sign out");
    }
  });

  document.getElementById("createProjectForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = document.getElementById("newProjectName");
    try {
      const project = await createProject(state.user.uid, input.value);
      input.value = "";
      state.projects = [...state.projects, project].sort((a, b) => a.name.localeCompare(b.name));
      await selectProject(project);
      setStatus(`Project “${project.name}” created.`, "success");
    } catch (error) {
      showError(error, "Unable to create project");
    }
  });

  elements.projectList.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-project-id]");
    if (!button) return;
    const project = state.projects.find((item) => item.id === button.dataset.projectId);
    if (project) await selectProject(project);
  });

  elements.uploadButton.addEventListener("click", () => elements.fileInput.click());
  document.getElementById("projectBrowseFiles").addEventListener("click", () => elements.fileInput.click());
  elements.fileInput.addEventListener("change", async () => {
    await uploadFiles(elements.fileInput.files);
    elements.fileInput.value = "";
  });

  elements.dropZone.addEventListener("click", (event) => {
    if (event.target.closest("button")) return;
    elements.fileInput.click();
  });
  elements.dropZone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      elements.fileInput.click();
    }
  });
  for (const eventName of ["dragenter", "dragover"]) {
    elements.dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      elements.dropZone.classList.add("is-dragging");
    });
  }
  for (const eventName of ["dragleave", "drop"]) {
    elements.dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      elements.dropZone.classList.remove("is-dragging");
      if (eventName === "drop") uploadFiles(event.dataTransfer.files);
    });
  }

  document.querySelectorAll("[data-project-folder]").forEach((button) => {
    button.addEventListener("click", () => {
      state.folder = button.dataset.projectFolder;
      document.querySelectorAll("[data-project-folder]").forEach((folderButton) => {
        folderButton.classList.toggle("active", folderButton === button);
      });
      renderDocuments();
    });
  });
  elements.documentSearch.addEventListener("input", renderDocuments);
  elements.documentFilter.addEventListener("change", renderDocuments);
  elements.documentSort.addEventListener("change", renderDocuments);

  elements.documentList.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-document-action]");
    if (!button) return;
    const documentRecord = state.documents.find((item) => item.fileId === button.dataset.fileId);
    if (!documentRecord) return;
    const action = button.dataset.documentAction;
    if (action === "preview") await previewDocument(documentRecord);
    else if (action === "download") await downloadDocument(documentRecord);
    else if (action === "rename") {
      const nextName = window.prompt("Rename document (keep the file extension):", documentRecord.fileName);
      if (nextName === null) return;
      try {
        await renameProjectDocument(state.selectedProject.id, documentRecord, nextName);
        await loadDocuments();
        setStatus("Document renamed.", "success");
      } catch (error) {
        showError(error, "Unable to rename document");
      }
    } else if (action === "delete") {
      if (!window.confirm(`Permanently delete “${documentRecord.fileName}”?`)) return;
      try {
        await deleteProjectDocument(state.selectedProject.id, documentRecord);
        await loadDocuments();
        setStatus("Document deleted.", "success");
      } catch (error) {
        showError(error, "Unable to delete document");
      }
    }
  });

  const previewDialog = document.getElementById("projectFilePreview");
  document.getElementById("projectPreviewClose").addEventListener("click", closePreview);
  previewDialog.addEventListener("close", closePreview);

  if (!isProjectFirebaseConfigured) {
    setAuthError("Firebase is not configured. Copy .env.example to .env, add your Firebase web app settings, then rebuild.");
  } else {
    onAuthStateChanged(
      projectAuth,
      async (user) => {
        state.user = user;
        state.selectedProject = null;
        state.documents = [];
        updateProjectVisibility();
        if (!user) {
          state.projects = [];
          elements.projectList.replaceChildren();
          setStatus("");
          return;
        }
        elements.accountEmail.textContent = user.email || "Signed-in user";
        setStatus("Loading your projects…");
        try {
          await loadProjects();
          setStatus("");
        } catch (error) {
          showError(error, "Unable to load projects");
        }
      },
      (error) => showError(error, "Firebase authentication failed"),
    );
  }
})();
