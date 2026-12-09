import {
    readSession,
    assertCurrent,
    establishSession,
    endSession,
    expireSession,
} from "./session.js";

export class ApiError extends Error {
    constructor(message, status) {
        super(message);
        this.name = "ApiError";
        this.status = status;
    }
}

const CASE_PAGE_SIZE = 500;

function evidenceFilename(title, extension) {
    const base = title
        .normalize("NFKD")
        .replace(/\p{M}/gu, "")
        .replace(/[^A-Za-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
    return `${base || "capture"}_${Date.now()}.${extension}`;
}

export class OwlculusAPI {
    constructor(snapshot = null) {
        this.snapshot = snapshot;
    }

    async request(endpoint, options = {}) {
        const snapshot = this.snapshot
            ? await assertCurrent(this.snapshot)
            : await readSession();
        return this.#requestWithSession(snapshot, endpoint, options);
    }

    async #requestWithSession(snapshot, endpoint, options = {}) {
        const url = new URL(`${snapshot.endpoint}${endpoint}`);
        if (
            !endpoint.startsWith("/api/") ||
            !url.href.startsWith(`${snapshot.endpoint}/api/`)
        ) {
            throw new Error("Invalid API request path");
        }
        const headers = new Headers(options.headers);
        headers.delete("Authorization");
        if (!options.skipAuth) {
            if (!snapshot.session?.token)
                throw new Error("Please sign in to this instance.");
            headers.set(
                "Authorization",
                `${snapshot.session.tokenType} ${snapshot.session.token}`,
            );
        }
        try {
            const response = await fetch(url, {
                ...options,
                headers,
                redirect: "error",
            });

            if (!response.ok) {
                if (response.status === 401 && !options.skipAuth) {
                    await expireSession(snapshot);
                }
                let error;
                const responseText = await response.text();

                try {
                    error = JSON.parse(responseText);
                } catch {
                    error = {
                        detail:
                            responseText ||
                            `HTTP ${response.status}: ${response.statusText}`,
                    };
                }

                if (error.detail && Array.isArray(error.detail)) {
                    const errorMessages = error.detail
                        .map((e) => `${e.loc?.join(".")} - ${e.msg}`)
                        .join(", ");
                    throw new ApiError(
                        `Validation errors: ${errorMessages}`,
                        response.status,
                    );
                }

                throw new ApiError(
                    error.detail ||
                        `HTTP ${response.status}: ${response.statusText}`,
                    response.status,
                );
            }

            const result = await response.json();
            await assertCurrent(snapshot);
            return result;
        } catch (error) {
            console.error("API request failed:", error);
            throw error;
        }
    }

    async login(username, password) {
        const formData = new FormData();
        formData.append("username", username);
        formData.append("password", password);

        const snapshot = this.snapshot
            ? await assertCurrent(this.snapshot)
            : await readSession();
        const response = await this.#requestWithSession(
            snapshot,
            "/api/auth/login",
            {
                method: "POST",
                body: formData,
                skipAuth: true,
            },
        );

        if (response.access_token) {
            this.snapshot = await establishSession(snapshot, response);
        }

        return response;
    }

    async getCurrentUser() {
        return this.request("/api/users/me");
    }

    async getCases() {
        const cases = [];
        for (;;) {
            const params = new URLSearchParams({
                skip: cases.length,
                limit: CASE_PAGE_SIZE,
            });
            const page = await this.request(`/api/cases/?${params}`);
            cases.push(...page);
            if (page.length < CASE_PAGE_SIZE) return cases;
        }
    }

    async getFolderTree(caseId) {
        return this.request(`/api/evidence/case/${caseId}/folder-tree`);
    }

    async uploadEvidence(caseId, title, htmlContent, pageUrl, folder = null) {
        const file = new File([htmlContent], evidenceFilename(title, "html"), {
            type: "text/html",
        });
        return this.#uploadFile(
            caseId,
            title,
            file,
            `Captured from: ${pageUrl}`,
            folder,
        );
    }

    async uploadScreenshot(caseId, title, imageBlob, pageUrl, folder = null) {
        const file = new File([imageBlob], evidenceFilename(title, "png"), {
            type: "image/png",
        });
        return this.#uploadFile(
            caseId,
            title,
            file,
            `Screenshot captured from: ${pageUrl}`,
            folder,
        );
    }

    async #uploadFile(caseId, title, file, description, folder) {
        const formData = new FormData();
        formData.append("files", file);
        formData.append("description", description);
        if (folder?.folder_path) {
            formData.append("folder_path", folder.folder_path);
        }
        if (folder?.id) {
            formData.append("parent_folder_id", folder.id);
        }

        const queryParams = new URLSearchParams({
            title,
            case_id: caseId,
            category: "Documents",
        });

        return this.request(`/api/evidence/?${queryParams}`, {
            method: "POST",
            body: formData,
        });
    }

    async logout() {
        await endSession();
        this.snapshot = null;
    }
}
