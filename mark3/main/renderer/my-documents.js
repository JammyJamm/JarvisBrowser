import {
  getProjectFileExtension,
  validateProjectFile,
} from "../../database/projectDocumentValidation.js";

(() => {
  const card = document.getElementById("myDocCard");
  if (!card || card.dataset.initialized === "true") return;
  card.dataset.initialized = "true";

  const rootFolder = { id: "root", folderName: "My Doc" };
  const state = {
    folders: [rootFolder],
    selectedFolder: rootFolder,
    documents: [],
    view: "files",
    previewUrl: "",
    thumbnailUrls: new Set(),
    thumbnailObserver: null,
    uploadProgress: new Map(),
  };
  const elements = {
    status: document.getElementById("myDocStatus"),
    workspace: document.getElementById("myDocWorkspace"),
    folderNav: document.getElementById("myDocFolderNav"),
    viewNav: document.getElementById("myDocViewNav"),
    folderForm: document.getElementById("myDocCreateFolderForm"),
    folderName: document.getElementById("myDocFolderName"),
    uploadButton: document.getElementById("myDocUploadButton"),
    fileInput: document.getElementById("myDocFileInput"),
    dropZone: document.getElementById("myDocDropZone"),
    progress: document.getElementById("myDocUploadProgress"),
    files: document.getElementById("myDocFiles"),
    imageSection: document.getElementById("myDocImageSection"),
    imageCount: document.getElementById("myDocImageCount"),
    imageSummary: document.getElementById("myDocImageSummary"),
    images: document.getElementById("myDocImages"),
  };

  function setStatus(message, kind = "") {
    elements.status.textContent = message;
    elements.status.dataset.state = kind;
  }

  function reportError(error, prefix) {
    const message = error?.message || String(error);
    console.error(`[My Doc] ${prefix}:`, error);
    setStatus(`${prefix}: ${message}`, "error");
  }

  function textElement(tagName, className, value) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    element.textContent = value;
    return element;
  }

  function iconElement(name, className = "feather-icon") {
    const icon = document.createElement("span");
    icon.className = className;
    icon.dataset.feather = name;
    icon.setAttribute("aria-hidden", "true");
    icon.style.setProperty("--feather-mask", `url("./icon/${name}.svg")`);
    return icon;
  }

  function fileType(record) {
    if (record.fileType === "application/pdf") return "pdf";
    if (record.fileType.startsWith("image/")) return "image";
    return "file";
  }

  function fileTimestamp(record) {
    const date = new Date(record.uploadedAt);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function displayDate(record) {
    return fileTimestamp(record)?.toLocaleDateString() || "Date unavailable";
  }

  function displaySize(size) {
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(0)} KB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  }

  function currentFolderDocuments() {
    return state.documents.filter(
      (record) => record.folderId === state.selectedFolder.id,
    );
  }

  function revokeThumbnailUrls() {
    for (const url of state.thumbnailUrls) URL.revokeObjectURL(url);
    state.thumbnailUrls.clear();
    state.thumbnailObserver?.disconnect();
    state.thumbnailObserver = null;
  }

  function updateFolderCounts() {
    const counts = new Map();
    for (const record of state.documents) {
      counts.set(record.folderId, (counts.get(record.folderId) || 0) + 1);
    }
    elements.folderNav.querySelectorAll("[data-folder-count]").forEach((count) => {
      count.textContent = String(counts.get(count.dataset.folderCount) || 0);
    });
  }

  function renderFolders() {
    elements.folderNav.replaceChildren();
    for (const folder of state.folders) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "my-doc-folder";
      button.classList.toggle("active", folder.id === state.selectedFolder.id);
      button.dataset.myDocFolder = folder.id;
      button.append(iconElement("folder"));
      button.append(document.createTextNode(folder.folderName));
      const count = textElement("span", "my-doc-folder-count", "0");
      count.dataset.folderCount = folder.id;
      button.append(count);
      elements.folderNav.append(button);
    }
    updateFolderCounts();
  }

  function fallbackThumbnail(record) {
    const fallback = document.createElement("div");
    fallback.className = "my-doc-thumbnail-fallback";
    fallback.append(iconElement(fileType(record) === "pdf" ? "file-text" : "file"));
    fallback.append(
      textElement(
        "span",
        "",
        getProjectFileExtension(record.fileName).toUpperCase(),
      ),
    );
    return fallback;
  }

  function createThumbnail(record) {
    const type = fileType(record);
    if (type === "image") {
      const image = document.createElement("img");
      image.className = "my-doc-thumbnail-image";
      image.alt = `Preview of ${record.fileName}`;
      image.loading = "lazy";
      image.dataset.thumbnailType = "image";
      return image;
    }
    if (type === "pdf") {
      const canvas = document.createElement("canvas");
      canvas.className = "my-doc-thumbnail-canvas";
      canvas.dataset.thumbnailType = "pdf";
      return canvas;
    }
    return fallbackThumbnail(record);
  }

  async function getFileContent(fileId) {
    const result = await window.myDocumentsAPI.getFile(fileId);
    return new Uint8Array(result.bytes);
  }

  function observeThumbnail(target, record) {
    if (!state.thumbnailObserver) {
      state.thumbnailObserver = new IntersectionObserver((entries, observer) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.unobserve(entry.target);
          loadThumbnail(entry.target, entry.target.dataset.fileId).catch((error) => {
            console.error("[My Doc] Could not create document thumbnail:", error);
            if (entry.target.isConnected) {
              const file = state.documents.find(
                (item) => item.fileId === entry.target.dataset.fileId,
              );
              if (file) {
                entry.target.replaceWith(fallbackThumbnail(file));
                setStatus(`Preview unavailable for ${file.fileName}: ${error.message}`, "error");
              }
            }
          });
        }
      }, { rootMargin: "160px" });
    }
    target.dataset.fileId = record.fileId;
    state.thumbnailObserver.observe(target);
  }

  let pdfJsPromise;
  function loadPdfJs() {
    if (!pdfJsPromise) {
      pdfJsPromise = Promise.all([
        import("pdfjs-dist/legacy/build/pdf.mjs"),
        import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"),
      ]).then(([pdfjs, worker]) => {
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        return pdfjs;
      });
    }
    return pdfJsPromise;
  }

  async function loadThumbnail(target, fileId) {
    const record = state.documents.find((item) => item.fileId === fileId);
    if (!record || !target.isConnected) return;
    const bytes = await getFileContent(fileId);
    if (target.dataset.thumbnailType === "image") {
      const url = URL.createObjectURL(new Blob([bytes], { type: record.fileType }));
      state.thumbnailUrls.add(url);
      target.src = url;
      return;
    }

    const pdfjs = await loadPdfJs();
    const pdf = await pdfjs.getDocument({ data: bytes }).promise;
    try {
      const page = await pdf.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(160 / base.width, 105 / base.height);
      const viewport = page.getViewport({ scale });
      target.width = Math.ceil(viewport.width);
      target.height = Math.ceil(viewport.height);
      const context = target.getContext("2d");
      if (!context) throw new Error("Canvas preview is unavailable.");
      await page.render({ canvasContext: context, viewport }).promise;
    } finally {
      await pdf.destroy();
    }
  }

  function renderFiles() {
    elements.files.replaceChildren();
    const records = currentFolderDocuments();
    if (!records.length) {
      elements.files.append(
        textElement(
          "p",
          "my-doc-empty",
          "This folder is empty. Upload a file or create another folder.",
        ),
      );
      return;
    }

    for (const record of records) {
      const cardElement = document.createElement("article");
      cardElement.className = "my-doc-file-card";
      cardElement.setAttribute("role", "listitem");
      const thumbnailButton = document.createElement("button");
      thumbnailButton.type = "button";
      thumbnailButton.className = "my-doc-thumbnail";
      thumbnailButton.dataset.myDocAction = "preview";
      thumbnailButton.dataset.fileId = record.fileId;
      thumbnailButton.setAttribute("aria-label", `Preview ${record.fileName}`);
      const thumbnail = createThumbnail(record);
      thumbnailButton.append(thumbnail);
      if (thumbnail.dataset.thumbnailType) observeThumbnail(thumbnail, record);

      const details = document.createElement("div");
      details.className = "my-doc-file-details";
      details.append(
        textElement("strong", "my-doc-file-name", record.fileName),
        textElement(
          "span",
          "my-doc-file-meta",
          `${displaySize(record.fileSize)} · ${displayDate(record)}`,
        ),
      );
      const actions = document.createElement("div");
      actions.className = "my-doc-file-actions";
      const download = document.createElement("button");
      download.type = "button";
      download.className = "my-doc-icon-action";
      download.dataset.myDocAction = "download";
      download.dataset.fileId = record.fileId;
      download.title = "Download to this device";
      download.setAttribute("aria-label", `Download ${record.fileName}`);
      download.append(iconElement("download"));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "my-doc-icon-action is-danger";
      remove.dataset.myDocAction = "delete";
      remove.dataset.fileId = record.fileId;
      remove.title = "Delete document";
      remove.setAttribute("aria-label", `Delete ${record.fileName}`);
      remove.append(iconElement("trash-2"));
      actions.append(download, remove);
      cardElement.append(thumbnailButton, details, actions);
      elements.files.append(cardElement);
    }
  }

  function renderImageGallery() {
    elements.images.replaceChildren();
    const records = state.documents.filter((record) => fileType(record) === "image");
    elements.imageCount.textContent = String(records.length);
    elements.imageSummary.textContent =
      `${records.length} ${records.length === 1 ? "image" : "images"} across all folders`;
    if (!records.length) {
      elements.images.append(
        textElement("p", "my-doc-empty", "No images uploaded yet."),
      );
      return;
    }

    for (const record of records) {
      const cardElement = document.createElement("article");
      cardElement.className = "my-doc-file-card my-doc-image-card";
      cardElement.dataset.folderId = record.folderId;
      cardElement.setAttribute("role", "listitem");
      const thumbnailButton = document.createElement("button");
      thumbnailButton.type = "button";
      thumbnailButton.className = "my-doc-thumbnail";
      thumbnailButton.dataset.myDocAction = "preview";
      thumbnailButton.dataset.fileId = record.fileId;
      thumbnailButton.setAttribute("aria-label", `Preview ${record.fileName}`);
      const thumbnail = createThumbnail(record);
      thumbnailButton.append(thumbnail);
      observeThumbnail(thumbnail, record);

      const details = document.createElement("div");
      details.className = "my-doc-file-details";
      details.append(
        textElement("strong", "my-doc-file-name", record.fileName),
        textElement(
          "span",
          "my-doc-file-meta",
          `${record.folderName} · ${displayDate(record)}`,
        ),
      );
      cardElement.append(thumbnailButton, details);
      elements.images.append(cardElement);
    }
  }

  function setView(view) {
    state.view = view === "images" ? "images" : "files";
    const showingImages = state.view === "images";
    elements.files.hidden = showingImages;
    elements.imageSection.hidden = !showingImages;
    elements.viewNav.querySelectorAll("[data-my-doc-view]").forEach((button) => {
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.myDocView === state.view),
      );
    });
  }

  function renderDocumentViews() {
    revokeThumbnailUrls();
    renderFiles();
    renderImageGallery();
    setView(state.view);
  }

  async function loadLibrary() {
    const [folders, documents] = await Promise.all([
      window.myDocumentsAPI.listFolders(),
      window.myDocumentsAPI.listFiles(),
    ]);
    state.folders = folders;
    state.documents = documents;
    if (!state.folders.some((folder) => folder.id === state.selectedFolder.id)) {
      state.selectedFolder = rootFolder;
    }
    renderFolders();
    renderDocumentViews();
    elements.uploadButton.disabled = false;
  }

  function makeProgress(file) {
    const item = document.createElement("div");
    item.className = "project-upload-item";
    const label = textElement("span", "project-upload-name", file.name);
    const detail = textElement("span", "project-upload-detail", "Preparing…");
    const progress = document.createElement("progress");
    progress.removeAttribute("value");
    item.append(label, detail, progress);
    elements.progress.prepend(item);
    return { item, detail, progress };
  }

  async function uploadFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    let completed = 0;
    const failures = [];
    let libraryRefreshed = true;
    elements.uploadButton.disabled = true;
    for (const file of files) {
      const progress = makeProgress(file);
      try {
        const validation = validateProjectFile(file);
        const uploadId = crypto.randomUUID();
        state.uploadProgress.set(uploadId, progress);
        progress.detail.textContent = "Uploading…";
        const bytes = new Uint8Array(await file.arrayBuffer());
        await window.myDocumentsAPI.uploadFile({
          fileName: file.name,
          fileType: validation.mimeType,
          folderId: state.selectedFolder.id,
          uploadId,
          bytes,
        });
        state.uploadProgress.delete(uploadId);
        progress.progress.value = 100;
        progress.item.classList.add("is-complete");
        progress.detail.textContent = "Uploaded";
        completed += 1;
      } catch (error) {
        for (const [uploadId, item] of state.uploadProgress) {
          if (item === progress) state.uploadProgress.delete(uploadId);
        }
        progress.item.classList.add("has-error");
        progress.detail.textContent = error.message || "Upload failed";
        failures.push(`${file.name}: ${error.message || String(error)}`);
        console.error(`[My Doc] Upload failed for ${file.name}:`, error);
      }
    }
    try {
      await loadLibrary();
    } catch (error) {
      libraryRefreshed = false;
      reportError(error, "Upload finished, but the library could not refresh");
    } finally {
      elements.uploadButton.disabled = false;
    }
    if (!libraryRefreshed) return;
    if (failures.length) {
      setStatus(
        `${completed} uploaded; ${failures.length} failed. ${failures.join(" · ")}`,
        "error",
      );
    } else {
      setStatus(
        `${completed} ${completed === 1 ? "file" : "files"} uploaded successfully.`,
        "success",
      );
    }
  }

  function closePreview() {
    const dialog = document.getElementById("myDocPreviewDialog");
    if (dialog.open) dialog.close();
    document.getElementById("myDocPreviewImage").removeAttribute("src");
    document.getElementById("myDocPreviewPdf").removeAttribute("src");
    document.getElementById("myDocPreviewImage").hidden = true;
    document.getElementById("myDocPreviewPdf").hidden = true;
    if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
    state.previewUrl = "";
  }

  async function previewDocument(record) {
    const type = fileType(record);
    if (type === "file") {
      setStatus("Preview is available for PDFs and images.", "error");
      return;
    }
    try {
      setStatus(`Loading ${record.fileName} securely…`);
      const bytes = await getFileContent(record.fileId);
      state.previewUrl = URL.createObjectURL(
        new Blob([bytes], { type: record.fileType }),
      );
      document.getElementById("myDocPreviewTitle").textContent = record.fileName;
      if (type === "image") {
        const image = document.getElementById("myDocPreviewImage");
        image.src = state.previewUrl;
        image.alt = record.fileName;
        image.hidden = false;
      } else {
        const pdf = document.getElementById("myDocPreviewPdf");
        pdf.src = state.previewUrl;
        pdf.hidden = false;
      }
      document.getElementById("myDocPreviewDialog").showModal();
      setStatus("");
    } catch (error) {
      reportError(error, "Unable to preview document");
    }
  }

  async function downloadDocument(record) {
    try {
      const result = await window.myDocumentsAPI.downloadFile(record.fileId);
      if (!result.cancelled) setStatus(`${record.fileName} downloaded.`, "success");
    } catch (error) {
      reportError(error, "Unable to download document");
    }
  }

  elements.folderForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await window.myDocumentsAPI.createFolder(elements.folderName.value);
      elements.folderName.value = "";
      await loadLibrary();
      setStatus("Folder created in your Supabase library.", "success");
    } catch (error) {
      reportError(error, "Unable to create folder");
    }
  });

  elements.folderNav.addEventListener("click", (event) => {
    const button = event.target.closest("[data-my-doc-folder]");
    if (!button) return;
    const folder = state.folders.find((item) => item.id === button.dataset.myDocFolder);
    if (!folder) return;
    state.selectedFolder = folder;
    renderFolders();
    renderDocumentViews();
  });

  elements.viewNav.addEventListener("click", (event) => {
    const button = event.target.closest("[data-my-doc-view]");
    if (button) setView(button.dataset.myDocView);
  });

  elements.uploadButton.addEventListener("click", () => elements.fileInput.click());
  document
    .getElementById("myDocBrowseButton")
    .addEventListener("click", () => elements.fileInput.click());
  elements.fileInput.addEventListener("change", async () => {
    await uploadFiles(elements.fileInput.files);
    elements.fileInput.value = "";
  });

  elements.dropZone.addEventListener("click", (event) => {
    if (!event.target.closest("button")) elements.fileInput.click();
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

  const handleFileAction = async (event) => {
    const button = event.target.closest("[data-my-doc-action]");
    if (!button) return;
    const record = state.documents.find((item) => item.fileId === button.dataset.fileId);
    if (!record) return;
    if (button.dataset.myDocAction === "preview") {
      await previewDocument(record);
    } else if (button.dataset.myDocAction === "download") {
      await downloadDocument(record);
    } else if (
      button.dataset.myDocAction === "delete" &&
      window.confirm(`Permanently delete “${record.fileName}”?`)
    ) {
      try {
        await window.myDocumentsAPI.deleteFile(record.fileId);
        await loadLibrary();
        setStatus(`${record.fileName} deleted.`, "success");
      } catch (error) {
        reportError(error, "Unable to delete document");
      }
    }
  };
  elements.files.addEventListener("click", handleFileAction);
  elements.images.addEventListener("click", handleFileAction);

  const previewDialog = document.getElementById("myDocPreviewDialog");
  document
    .getElementById("myDocPreviewClose")
    .addEventListener("click", closePreview);
  previewDialog.addEventListener("close", closePreview);

  if (!window.myDocumentsAPI) {
    setStatus(
      "My Doc requires the Jarvis desktop backend. Restart the desktop app to connect.",
      "error",
    );
    return;
  }
  window.myDocumentsAPI.onUploadProgress(({ uploadId, percent }) => {
    const progress = state.uploadProgress.get(uploadId);
    if (!progress) return;
    progress.progress.value = percent;
    progress.detail.textContent = `Uploading… ${percent}%`;
  });
  elements.workspace.hidden = false;
  elements.uploadButton.disabled = true;
  setStatus("Connecting to your private Supabase library…");
  loadLibrary()
    .then(() => setStatus(""))
    .catch((error) => reportError(error, "Unable to load your Supabase library"));
})();
