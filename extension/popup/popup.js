import { OwlculusAPI } from "../utils/api.js";
import {
    readSession,
    updateSession,
    assertCurrent,
    watchSession,
} from "../utils/session.js";

const SIGNED_OUT = "Signed out. Sign in again in Settings.";

let api;
let generation = 0;
watchSession(async () => {
    const started = ++generation;
    showLoginSection();
    const { session } = await readSession();
    if (started !== generation) return;
    updateStatus(
        session?.token
            ? "Instance or session changed. Reopen the popup."
            : SIGNED_OUT,
    );
});

let currentUser = null;
let cases = [];
let busy = false;
let uploaded = false;
let foldersReady = false;
let readOnly = false;

document.addEventListener("DOMContentLoaded", async () => {
    await initializePopup();
    setupEventListeners();
});

async function initializePopup() {
    const started = generation;
    try {
        const snapshot = await readSession();
        if (!snapshot.session?.token) {
            showLoginSection();
            updateStatus("Not logged in");
            return;
        }
        api = new OwlculusAPI(snapshot);
        try {
            currentUser = await api.getCurrentUser();
            const userData = {
                username: currentUser.username,
                role: currentUser.role,
            };
            await updateSession(snapshot, { user: userData });
            await assertCurrent(snapshot);

            if (started !== generation) return;
            setReadOnly(currentUser.role === "Analyst");
            showCaptureSection();
            updateStatus(`Connected to ${snapshot.endpoint}`);
            document.getElementById("username").textContent =
                currentUser.username;

            await loadCases();
            await setDefaultTitle();
        } catch (error) {
            console.error("Auth check failed:", error);
            showLoginSection();
            updateStatus(
                error.status === 401 ? SIGNED_OUT : "Authentication failed",
            );
        }
    } catch (error) {
        console.error("Initialization error:", error);
        showLoginSection();
        updateStatus("Extension error");
    }
}

function setupEventListeners() {
    document.getElementById("open-settings").addEventListener("click", () => {
        chrome.runtime.openOptionsPage();
    });

    document.getElementById("logout").addEventListener("click", async () => {
        await api.logout();
        showLoginSection();
        updateStatus("Logged out");
    });

    document
        .getElementById("capture-btn")
        .addEventListener("click", captureCurrentPage);
    document
        .getElementById("screenshot-btn")
        .addEventListener("click", captureScreenshot);

    document
        .getElementById("case-select")
        .addEventListener("change", async (e) => {
            if (e.target.value) {
                await updateSession(api.snapshot, {
                    lastCaseId: e.target.value,
                });
                await loadFolders(e.target.value);
            } else {
                foldersReady = false;
                updateCaptureButtons();
                const folderSelect = document.getElementById("folder-select");
                folderSelect.innerHTML =
                    '<option value="">Select a case first</option>';
            }
        });
}

function showLoginSection() {
    currentUser = null;
    cases = [];
    foldersReady = false;
    setReadOnly(false);
    document.getElementById("username").textContent = "";
    document.getElementById("case-select").innerHTML =
        '<option value="">Select a case...</option>';
    document.getElementById("folder-select").innerHTML =
        '<option value="">Select a case first</option>';
    document.getElementById("login-section").classList.remove("hidden");
    document.getElementById("capture-section").classList.add("hidden");
}

function showCaptureSection() {
    document.getElementById("login-section").classList.add("hidden");
    document.getElementById("capture-section").classList.remove("hidden");
}

function updateStatus(message) {
    document.getElementById("status").textContent = message;
}

async function loadCases() {
    const started = generation;
    try {
        const caseSelect = document.getElementById("case-select");
        caseSelect.innerHTML = '<option value="">Loading cases...</option>';

        const result = await api.getCases();
        if (started !== generation) return;
        cases = result;

        if (cases.length === 0) {
            caseSelect.innerHTML =
                '<option value="">No cases available</option>';
            return;
        }

        caseSelect.innerHTML = '<option value="">Select a case...</option>';
        cases.forEach((caseItem) => {
            const option = document.createElement("option");
            option.value = caseItem.id;
            option.textContent = `${caseItem.case_number} - ${caseItem.title}`;
            caseSelect.appendChild(option);
        });

        const current = await assertCurrent(api.snapshot);
        const lastCaseId = current.session.lastCaseId;
        if (started !== generation) return;
        if (lastCaseId && cases.find((c) => c.id == lastCaseId)) {
            caseSelect.value = lastCaseId;
            await loadFolders(lastCaseId);
        }
    } catch (error) {
        console.error("Failed to load cases:", error);
        document.getElementById("case-select").innerHTML =
            '<option value="">Failed to load cases</option>';
    }
}

async function loadFolders(caseId) {
    const started = generation;
    foldersReady = false;
    updateCaptureButtons();
    try {
        const folderSelect = document.getElementById("folder-select");
        folderSelect.innerHTML = '<option value="">Loading folders...</option>';

        const evidenceItems = await api.getFolderTree(caseId);

        if (started !== generation || !isSelectedCase(caseId)) return;

        // Filter to only get folders (not files)
        const folders = evidenceItems
            ? evidenceItems.filter((item) => item.is_folder)
            : [];

        if (folders.length === 0) {
            folderSelect.innerHTML =
                '<option value="">No folders: create one in Owlculus first</option>';
            return;
        }

        // Build hierarchical structure following the main app's approach
        const itemMap = new Map();
        const rootItems = [];

        // First pass: create all folder items
        folders.forEach((folder) => {
            const item = {
                id: folder.id,
                title: folder.title,
                folder_path: folder.folder_path,
                parent_folder_id: folder.parent_folder_id,
                children: [],
            };
            itemMap.set(folder.id, item);
        });

        // Second pass: build hierarchy
        itemMap.forEach((item) => {
            if (item.parent_folder_id && itemMap.has(item.parent_folder_id)) {
                const parent = itemMap.get(item.parent_folder_id);
                parent.children.push(item);
            } else {
                rootItems.push(item);
            }
        });

        // Sort items: by title
        const sortItems = (items) => {
            return items
                .sort((a, b) => a.title.localeCompare(b.title))
                .map((item) => ({
                    ...item,
                    children: item.children
                        ? sortItems(item.children)
                        : item.children,
                }));
        };

        const sortedItems = sortItems(rootItems);

        // Build folder options with proper hierarchy
        folderSelect.innerHTML =
            '<option value="">Select a folder (or save to root)</option>';

        function addFolderOptions(folderList, level = 0, parentPrefix = "") {
            folderList.forEach((folder, index) => {
                const option = document.createElement("option");
                option.value = JSON.stringify({
                    id: folder.id,
                    folder_path: folder.folder_path,
                });

                // Build visual hierarchy with proper indentation and tree lines
                const isLast = index === folderList.length - 1;
                let prefix = parentPrefix;

                if (level > 0) {
                    // Add tree structure characters
                    prefix += isLast ? "└─ " : "├─ ";
                }

                option.textContent = `${prefix}📁 ${folder.title}`;
                folderSelect.appendChild(option);

                // Recursively add children with updated parent prefix
                if (folder.children && folder.children.length > 0) {
                    const childPrefix =
                        parentPrefix +
                        (level > 0 ? (isLast ? "   " : "│  ") : "");
                    addFolderOptions(folder.children, level + 1, childPrefix);
                }
            });
        }

        addFolderOptions(sortedItems);
        foldersReady = true;
        updateCaptureButtons();
    } catch (error) {
        console.error("Failed to load folders:", error);
        if (started !== generation || !isSelectedCase(caseId)) return;
        document.getElementById("folder-select").innerHTML =
            '<option value="">Failed to load folders</option>';
    }
}

function isSelectedCase(caseId) {
    return document.getElementById("case-select").value === String(caseId);
}

async function setDefaultTitle() {
    try {
        const [tab] = await chrome.tabs.query({
            active: true,
            currentWindow: true,
        });
        if (tab && tab.title) {
            document.getElementById("title-input").placeholder = tab.title;
        }
    } catch (error) {
        console.error("Failed to get tab title:", error);
    }
}

async function captureCurrentPage() {
    await runCapture(
        "capture-btn",
        "Save Page",
        "Evidence uploaded successfully!",
        async (tab, caseId, folder, uploading) => {
            const captureResult = await capturePageHTML(tab);
            uploading();
            const title =
                document.getElementById("title-input").value ||
                tab.title ||
                "Captured Page";
            return api.uploadEvidence(
                caseId,
                title,
                captureResult.html,
                tab.url,
                folder,
            );
        },
    );
}

async function captureScreenshot() {
    await runCapture(
        "screenshot-btn",
        "Screenshot",
        "Screenshot uploaded successfully!",
        async (tab, caseId, folder, uploading) => {
            const dataUrl = await chrome.tabs.captureVisibleTab(null, {
                format: "png",
            });
            uploading();
            const title =
                document.getElementById("title-input").value ||
                `Screenshot - ${tab.title || "Unknown Page"}`;
            const blob = await (await fetch(dataUrl)).blob();
            return api.uploadScreenshot(caseId, title, blob, tab.url, folder);
        },
    );
}

async function capturePageHTML(tab) {
    let captureResult;
    try {
        captureResult = await chrome.tabs.sendMessage(tab.id, {
            action: "captureHTML",
        });
    } catch (error) {
        if (!error.message.includes("Could not establish connection")) {
            throw error;
        }
        await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ["content/content.js"],
        });
        captureResult = await chrome.tabs.sendMessage(tab.id, {
            action: "captureHTML",
        });
    }
    if (!captureResult.success) {
        throw new Error(captureResult.error || "Failed to capture page");
    }
    return captureResult;
}

function selectedFolder() {
    const value = document.getElementById("folder-select").value;
    if (!value) return null;
    try {
        return JSON.parse(value);
    } catch (error) {
        console.error("Failed to parse folder info:", error);
        return null;
    }
}

function assertUploaded(response) {
    if (response?.failed?.length) {
        throw new Error(response.failed.map((item) => item.error).join("; "));
    }
    if (!response?.created?.length) {
        throw new Error("Upload returned no results");
    }
}

async function runCapture(buttonId, idleLabel, successMessage, upload) {
    const button = document.getElementById(buttonId);
    const btnText = button.querySelector(".btn-text");
    const spinner = button.querySelector(".spinner");

    const caseId = parseInt(document.getElementById("case-select").value, 10);
    if (!caseId) {
        showResult("Please select a case", "error");
        return;
    }
    const folder = selectedFolder();

    busy = true;
    updateCaptureButtons();
    btnText.textContent = "Capturing...";
    spinner.classList.remove("hidden");
    document.getElementById("result").classList.add("hidden");

    try {
        const [tab] = await chrome.tabs.query({
            active: true,
            currentWindow: true,
        });
        const response = await upload(tab, caseId, folder, () => {
            btnText.textContent = "Uploading...";
        });
        assertUploaded(response);
        uploaded = true;
        showResult(successMessage, "success");
        setTimeout(() => {
            window.close();
        }, 2000);
    } catch (error) {
        console.error("Capture error:", error);
        showResult(error.message || "Failed to capture", "error");
    } finally {
        busy = false;
        updateCaptureButtons();
        btnText.textContent = idleLabel;
        spinner.classList.add("hidden");
    }
}

function setReadOnly(value) {
    readOnly = value;
    document
        .getElementById("read-only-notice")
        .classList.toggle("hidden", !readOnly);
    document
        .querySelector(".button-group")
        .classList.toggle("hidden", readOnly);
    updateCaptureButtons();
}

function updateCaptureButtons() {
    const disabled = busy || uploaded || readOnly || !foldersReady;
    document.getElementById("capture-btn").disabled = disabled;
    document.getElementById("screenshot-btn").disabled = disabled;
}

function showResult(message, type) {
    const resultDiv = document.getElementById("result");
    resultDiv.textContent = message;
    resultDiv.className = `result ${type}`;
    resultDiv.classList.remove("hidden");
}
