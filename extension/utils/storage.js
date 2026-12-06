import { cryptoHelper } from "./crypto.js";

const ENCRYPTION_KEY_NAME = "_owlculus_encryption_key";
const ENCRYPTED_PREFIX = "enc_";

class EncryptedStorage {
    #keyPromise = null;

    ensureEncryptionKey() {
        this.#keyPromise ??= navigator.locks
            .request("owlculus-encryption-key", () => this.#loadOrCreateKey())
            .catch((error) => {
                this.#keyPromise = null;
                throw error;
            });
        return this.#keyPromise;
    }

    async #loadOrCreateKey() {
        const result = await new Promise((resolve) =>
            chrome.storage.local.get([ENCRYPTION_KEY_NAME], resolve),
        );
        if (result[ENCRYPTION_KEY_NAME]) {
            return cryptoHelper.importKey(result[ENCRYPTION_KEY_NAME]);
        }
        const key = await cryptoHelper.generateKey();
        const exportedKey = await cryptoHelper.exportKey(key);
        await new Promise((resolve) =>
            chrome.storage.local.set(
                { [ENCRYPTION_KEY_NAME]: exportedKey },
                resolve,
            ),
        );
        return key;
    }

    async get(keys) {
        const key = await this.ensureEncryptionKey();

        return new Promise((resolve) => {
            const encryptedKeys = Array.isArray(keys)
                ? keys.map((k) => ENCRYPTED_PREFIX + k)
                : [ENCRYPTED_PREFIX + keys];

            chrome.storage.local.get(encryptedKeys, async (result) => {
                const decryptedResult = {};

                for (const [encKey, encValue] of Object.entries(result)) {
                    if (encValue) {
                        const originalKey = encKey.substring(
                            ENCRYPTED_PREFIX.length,
                        );
                        try {
                            decryptedResult[originalKey] = JSON.parse(
                                await cryptoHelper.decrypt(encValue, key),
                            );
                        } catch (e) {
                            console.error(
                                "Failed to decrypt value for",
                                originalKey,
                                e,
                            );
                        }
                    }
                }

                resolve(decryptedResult);
            });
        });
    }

    async set(items) {
        const key = await this.ensureEncryptionKey();
        const encryptedItems = {};

        for (const [itemKey, value] of Object.entries(items)) {
            try {
                const encrypted = await cryptoHelper.encrypt(
                    JSON.stringify(value),
                    key,
                );
                encryptedItems[ENCRYPTED_PREFIX + itemKey] = encrypted;
            } catch (e) {
                console.error("Failed to encrypt value for", itemKey, e);
            }
        }

        return new Promise((resolve) => {
            chrome.storage.local.set(encryptedItems, () => {
                resolve();
            });
        });
    }

    async remove(keys) {
        const encryptedKeys = Array.isArray(keys)
            ? keys.map((k) => ENCRYPTED_PREFIX + k)
            : [ENCRYPTED_PREFIX + keys];

        return new Promise((resolve) => {
            chrome.storage.local.remove(encryptedKeys, () => {
                resolve();
            });
        });
    }

    watch(keys, callback) {
        chrome.storage.onChanged.addListener((changes, area) => {
            if (
                area === "local" &&
                keys.some((key) => changes[ENCRYPTED_PREFIX + key])
            ) {
                callback();
            }
        });
    }
}

export const storage = new EncryptedStorage();

export const CONFIG_KEYS = {
    API_ENDPOINT: "apiEndpoint",
    SESSION: "session",
    SESSION_REVISION: "sessionRevision",
    AUTH_TOKEN: "authToken",
    TOKEN_TYPE: "tokenType",
    LAST_CASE_ID: "lastCaseId",
    USER_DATA: "userData",
};
