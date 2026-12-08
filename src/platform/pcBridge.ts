import type { NativeStorageInfo, ResourceFiles } from './resourceFiles';

export type PcStorageMode = 'appdata' | 'portable' | 'custom';

export interface PcStorageSetup {
    configured: boolean;
    mode: PcStorageMode;
    directory: string;
    appDataDir: string;
    portableDir: string;
    usableSpaceBytes: number;
    usedByResourcesBytes: number;
    fileCount: number;
}

interface PyWebViewApi {
    resource_read(name: string): Promise<{ text: string | null }>;
    resource_write(name: string, text: string): Promise<void>;
    resource_active(): Promise<{ version: string | null }>;
    resource_activate(version: string, expected: string | null): Promise<void>;
    resource_discard(name: string): Promise<void>;
    resource_storage_info(): Promise<NativeStorageInfo>;
    resource_prune(keep: string[]): Promise<{ deletedCount: number; freedBytes: number }>;
    get_storage_setup(): Promise<PcStorageSetup>;
    set_storage_mode(mode: PcStorageMode): Promise<{ status: 'selected' | 'cancelled'; setup: PcStorageSetup; appState?: Record<string, string> | null }>;
    sync_app_state(payload: Record<string, string>): Promise<void>;
    load_app_state(): Promise<Record<string, string> | null>;
    save_json_file(filename: string, text: string): Promise<{ status: 'saved' | 'cancelled' }>;
}

declare global {
    interface Window {
        pywebview?: { api?: PyWebViewApi };
    }
}

export function waitForPcApi(): Promise<PyWebViewApi> {
    if (window.pywebview?.api) return Promise.resolve(window.pywebview.api);
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('PC桌面桥接未就绪，请重试。')), 15000);
        const onReady = () => {
            if (window.pywebview?.api) {
                clearTimeout(timer);
                window.removeEventListener('pywebviewready', onReady);
                resolve(window.pywebview.api);
            }
        };
        window.addEventListener('pywebviewready', onReady);
    });
}

export function pcResourceFiles(): ResourceFiles {
    return {
        async read({ name }) { return (await waitForPcApi()).resource_read(name); },
        async write({ name, text }) { return (await waitForPcApi()).resource_write(name, text); },
        async active() { return (await waitForPcApi()).resource_active(); },
        async activate({ version, expected }) { return (await waitForPcApi()).resource_activate(version, expected); },
        async discard({ name }) { return (await waitForPcApi()).resource_discard(name); },
        async storageInfo() { return (await waitForPcApi()).resource_storage_info(); },
        async prune({ keep }) { return (await waitForPcApi()).resource_prune(keep); },
        async chooseDirectory() {
            const res = await (await waitForPcApi()).set_storage_mode('custom');
            return res.status === 'selected' ? { status: 'selected', treeUri: res.setup.directory } : { status: 'cancelled' };
        },
        async clearDirectory() {
            await (await waitForPcApi()).set_storage_mode('appdata');
        },
    };
}

export async function getPcStorageSetup(): Promise<PcStorageSetup> {
    return (await waitForPcApi()).get_storage_setup();
}

export async function setPcStorageMode(mode: PcStorageMode) {
    return (await waitForPcApi()).set_storage_mode(mode);
}

export async function savePcJsonFile(filename: string, text: string): Promise<'saved' | 'cancelled'> {
    return (await (await waitForPcApi()).save_json_file(filename, text)).status;
}

export function collectLocalAppState(): Record<string, string> {
    const payload: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('easy_cc_')) {
            const val = localStorage.getItem(key);
            if (val !== null) payload[key] = val;
        }
    }
    return payload;
}

export function applyLocalAppState(state: Record<string, string> | null | undefined): boolean {
    if (!state || typeof state !== 'object') return false;
    let changed = false;
    for (const [key, value] of Object.entries(state)) {
        if (key.startsWith('easy_cc_') && typeof value === 'string' && localStorage.getItem(key) !== value) {
            localStorage.setItem(key, value);
            changed = true;
        }
    }
    return changed;
}

export async function syncPcAppState(): Promise<void> {
    const api = await waitForPcApi();
    await api.sync_app_state(collectLocalAppState());
}

export async function loadPcAppState(): Promise<Record<string, string> | null> {
    const api = await waitForPcApi();
    return api.load_app_state();
}
