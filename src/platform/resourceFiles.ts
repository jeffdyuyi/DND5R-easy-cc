import { Capacitor, registerPlugin } from '@capacitor/core';
import { IS_PC_BUILD } from './build';
import { pcResourceFiles } from './pcBridge';

export interface NativeStorageInfo {
    usableSpaceBytes: number;
    totalSpaceBytes: number;
    usedByResourcesBytes: number;
    fileCount: number;
    customDirectory: string | null;
}

export interface ResourceFiles {
    read(options: { name: string }): Promise<{ text: string | null }>;
    write(options: { name: string; text: string }): Promise<void>;
    active(): Promise<{ version: string | null }>;
    activate(options: { version: string; expected: string | null }): Promise<void>;
    discard(options: { name: string }): Promise<void>;
    storageInfo?(): Promise<NativeStorageInfo>;
    prune?(options: { keep: string[] }): Promise<{ deletedCount: number; freedBytes: number }>;
    chooseDirectory?(): Promise<{ status: 'selected' | 'cancelled'; treeUri?: string }>;
    clearDirectory?(): Promise<void>;
}
const files = registerPlugin<ResourceFiles>('ResourceFiles');

/** Private JSON files on Android/PC; web builds continue using IndexedDB. */
export function nativeResourceFiles(): ResourceFiles {
    if (IS_PC_BUILD) return pcResourceFiles();
    if (Capacitor.getPlatform() !== 'android') throw Error('原生资料文件仅用于Android或PC桌面应用。');
    return files;
}
