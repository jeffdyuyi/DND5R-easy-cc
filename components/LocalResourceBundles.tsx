import { useEffect, useRef, useState } from 'react';
import { ResourceTaskStatus } from './ResourceTaskStatus';
import { LibraryOverlay } from './LibraryNavigation';
import { IS_ANDROID_BUILD, IS_NATIVE_BUNDLE, IS_PC_BUILD } from '../src/platform/build';
import { readDocuments } from '../src/content/fiveetools/platformDocuments';
import { createResourceBundle, readResourceBundle, ResourceBundle } from '../src/content/fiveetools/resourceBundle';
import { chooseNativeDirectory, clearNativeDirectory, getNativeStorageInfo, invalidateNativeCache, pruneNativeVersions } from '../src/platform/nativeSourceStore';
import { applyLocalAppState, getPcStorageSetup, setPcStorageMode, syncPcAppState } from '../src/platform/pcBridge';
import type { PcStorageMode, PcStorageSetup } from '../src/platform/pcBridge';
import type { NativeStorageInfo } from '../src/platform/resourceFiles';
import { downloadJson, exportMessage } from '../utils/files';
import type { useExternalResources } from '../hooks/useExternalResources';
export function LocalResourceBundles({ resources: r }: {
    resources: ReturnType<typeof useExternalResources>;
}) {
    const [open, setOpen] = useState(false);
    const input = useRef<HTMLInputElement>(null);
    const [pending, setPending] = useState<ResourceBundle | null>(null), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
    const [storageInfo, setStorageInfo] = useState<NativeStorageInfo | null>(null);
    const [pcSetup, setPcSetup] = useState<PcStorageSetup | null>(null);
    const refreshStorage = () => {
        if (!IS_NATIVE_BUNDLE) return;
        void getNativeStorageInfo().then(setStorageInfo).catch(() => {});
        if (IS_PC_BUILD) void getPcStorageSetup().then(setPcSetup).catch(() => {});
    };
    useEffect(() => {
        if (open) refreshStorage();
    }, [open]);
    const pickDirectory = async () => {
        setBusy(true);
        try {
            const res = await chooseNativeDirectory();
            setMessage(res.status === 'selected' ? '已设置自选长期存储目录，后续下载与更新将写入该目录。' : '已取消选择目录。');
            refreshStorage();
        } catch (error) {
            setMessage(String(error));
        } finally {
            setBusy(false);
        }
    };
    const resetDirectory = async () => {
        setBusy(true);
        try {
            await clearNativeDirectory();
            setMessage('已恢复应用私有存储目录。');
            refreshStorage();
        } catch (error) {
            setMessage(String(error));
        } finally {
            setBusy(false);
        }
    };
    const switchPcMode = async (mode: PcStorageMode) => {
        setBusy(true);
        try {
            await syncPcAppState().catch(() => {});
            const res = await setPcStorageMode(mode);
            if (res.status === 'cancelled') {
                setMessage('已取消切换目录。');
                return;
            }
            invalidateNativeCache();
            if (applyLocalAppState(res.appState)) {
                window.location.reload();
                return;
            }
            await syncPcAppState().catch(() => {});
            setMessage('已切换存档与资料目录：' + res.setup.directory);
            refreshStorage();
        } catch (error) {
            setMessage(String(error));
        } finally {
            setBusy(false);
        }
    };
    const pruneOld = async () => {
        setBusy(true);
        try {
            const res = await pruneNativeVersions();
            setMessage(res.deletedCount ? `已清理 ${res.deletedCount} 个旧版本文件，释放 ${(res.freedBytes / 1048576).toFixed(2)} MB。` : '当前没有可清理的旧版本文件。');
            refreshStorage();
        } catch (error) {
            setMessage(String(error));
        } finally {
            setBusy(false);
        }
    };
    const exportBundle = async () => {
        setBusy(true);
        setMessage('正在整理本地原文…');
        try {
            const documents = await readDocuments();
            if (!documents.length)
                throw Error('尚无可导出的外部资料。');
            const result = await downloadJson(await createResourceBundle(documents), 'easy-cc-sources-' + new Date().toISOString().slice(0, 10) + '.json');
            setMessage(exportMessage(result));
        }
        catch (error) {
            setMessage(String(error));
        }
        finally {
            setBusy(false);
        }
    };
    const choose = async (file?: File) => {
        setPending(null);
        if (!file)
            return;
        setBusy(true);
        setMessage('正在核对资料包…');
        try {
            const bundle = await readResourceBundle(await file.text());
            setPending(bundle);
            setOpen(true);
            setMessage('清单与文件校验通过，请核对后导入。');
        }
        catch (error) {
            setMessage(String(error));
        }
        finally {
            setBusy(false);
            if (input.current)
                input.current.value = '';
        }
    };
    const install = async () => {
        if (!pending)
            return;
        setBusy(true);
        setMessage('正在保存原文…');
        try {
            await r.installLocalDocuments(pending.files.map(file => file.document));
            setPending(null);
            setMessage('原文资料已导入本机。停用的资料来源仍需手动启用。');
        }
        catch (error) {
            setMessage(String(error));
        }
        finally {
            setBusy(false);
        }
    };
    const replacements = pending?.files.filter(file => r.documents.some(doc => doc.repository === file.document.repository && doc.path === file.document.path)).length || 0;
    return <article className="resource-manager-card local-resource-bundles" aria-label="本地资料"><header><h2>本地资料</h2><button type="button" onClick={() => setOpen(true)}>详情</button></header><div className="resource-manager-line"><button type="button" disabled={busy || r.busy || !r.ready} onClick={() => input.current?.click()}>导入资料包</button><button type="button" disabled={busy || r.busy || !r.ready || !r.documents.length} onClick={() => void exportBundle()}>导出资料包</button>{pending && <button type="button" onClick={() => setOpen(true)}>核对导入</button>}</div><input ref={input} type="file" accept=".json,application/json" hidden onChange={event => void choose(event.target.files?.[0])}/>{r.busy && r.operation === 'import' && <ResourceTaskStatus resources={r}/>}
        {message && !(r.busy && r.operation === 'import') && <p className="resource-local-message" role="status">{message}</p>}
        {open && <LibraryOverlay title={pending ? '核对导入' : '本地资料'} onClose={() => setOpen(false)} className="resource-detail-dialog"><div className="resource-management-scroll">{pending ? <><p>共 {pending.files.length} 个文件，{replacements} 个已存在。确认后按包内内容更新，其他文件保留。</p><details><summary>文件清单</summary><ul>{pending.files.map(file => <li key={file.document.repository + ':' + file.document.path}>{file.document.repository} / {file.document.path} · {file.document.revision.slice(0, 12)} · {file.bytes.toLocaleString()} B</li>)}</ul></details></> : <><p>{IS_PC_BUILD ? `当前存档与资料目录（${pcSetup?.mode === 'portable' ? '便携目录' : pcSetup?.mode === 'custom' ? '自选文件夹' : '系统用户目录'}）：${pcSetup?.directory || '加载中…'}` : IS_ANDROID_BUILD ? (storageInfo?.customDirectory ? '原文保存于用户自选存储目录。' : '原文保存于应用私有文件目录。') : '原文保存于当前浏览器的 IndexedDB。'}</p>{IS_NATIVE_BUNDLE && storageInfo && <><p>资料占用：{(storageInfo.usedByResourcesBytes / 1048576).toFixed(2)} MB（{storageInfo.fileCount} 个文件）；设备可用空间：{(storageInfo.usableSpaceBytes / 1048576).toFixed(1)} MB。</p><div className="resource-manager-line">{IS_PC_BUILD ? <><button type="button" disabled={busy || r.busy || pcSetup?.mode === 'appdata'} onClick={() => void switchPcMode('appdata')}>系统目录</button><button type="button" disabled={busy || r.busy || pcSetup?.mode === 'portable'} onClick={() => void switchPcMode('portable')}>便携目录</button><button type="button" disabled={busy || r.busy} onClick={() => void switchPcMode('custom')}>自选文件夹</button></> : <><button type="button" disabled={busy || r.busy} onClick={() => void pickDirectory()}>选择存储目录</button>{storageInfo.customDirectory && <button type="button" disabled={busy || r.busy} onClick={() => void resetDirectory()}>恢复默认目录</button>}</>}<button type="button" disabled={busy || r.busy} onClick={() => void pruneOld()}>清理旧版本缓存</button></div></>}<p>资料包包含原始 JSON、来源、修订和 SHA-256 校验，不包含角色、收藏、图片或应用本体。校验用于发现损坏，不认证作者身份。</p><p>清理站点或应用数据会删除内部资料，请保留导出文件。角色与收藏的备份在“本地备份”页。</p></>}{r.busy && r.operation === 'import' ? <ResourceTaskStatus resources={r}/> : message && <p role="status">{message}</p>}</div>{pending && <footer className="resource-package-footer"><button type="button" disabled={busy || r.busy} onClick={() => { setPending(null); setMessage('已取消导入。'); }}>取消导入</button><button type="button" disabled={busy || r.busy} onClick={() => void install()}>确认导入</button></footer>}</LibraryOverlay>}
    </article>;
}
