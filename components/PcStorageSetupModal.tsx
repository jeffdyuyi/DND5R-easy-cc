import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { applyLocalAppState, collectLocalAppState, getPcStorageSetup, loadPcAppState, setPcStorageMode, syncPcAppState } from '../src/platform/pcBridge';
import type { PcStorageMode, PcStorageSetup } from '../src/platform/pcBridge';

export function PcStorageGate({ children }: { children: ReactNode }) {
    const [setup, setSetup] = useState<PcStorageSetup | null>(null);
    const [ready, setReady] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const lastSnapshot = useRef<string>('');

    useEffect(() => {
        let live = true;
        void getPcStorageSetup().then(async info => {
            if (!live) return;
            setSetup(info);
            if (info.configured) {
                const remote = await loadPcAppState().catch(() => null);
                applyLocalAppState(remote);
                lastSnapshot.current = JSON.stringify(collectLocalAppState());
                setReady(true);
            }
        }).catch(err => {
            if (live) setError(String(err));
        });

        const flush = () => {
            const current = JSON.stringify(collectLocalAppState());
            if (current !== lastSnapshot.current) {
                lastSnapshot.current = current;
                void syncPcAppState().catch(() => {});
            }
        };
        const timer = setInterval(flush, 3000);
        window.addEventListener('beforeunload', flush);
        return () => {
            live = false;
            clearInterval(timer);
            window.removeEventListener('beforeunload', flush);
        };
    }, []);

    if (ready) return <>{children}</>;

    const choose = async (mode: PcStorageMode) => {
        setBusy(true);
        setError('');
        try {
            const res = await setPcStorageMode(mode);
            if (res.status === 'cancelled') {
                setBusy(false);
                return;
            }
            applyLocalAppState(res.appState);
            lastSnapshot.current = JSON.stringify(collectLocalAppState());
            await syncPcAppState().catch(() => {});
            setSetup(res.setup);
            setReady(true);
        } catch (err) {
            setError(String(err));
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="pixel-app app-shell">
            <div className="support-dialog pc-storage-setup-dialog" style={{ margin: 'auto', maxWidth: 520, padding: 16 }} role="dialog" aria-labelledby="pc-storage-heading">
                <header><h2 id="pc-storage-heading">选择存档与资料保存位置</h2></header>
                <div className="resource-management-scroll">
                    {!setup && !error ? (
                        <p>正在检查本地存储配置…</p>
                    ) : (
                        <>
                            <p>首次使用请先选择角色存档、收藏与本地资料的保存位置；后续可在「信息 → 本地资料 → 详情」随时调整。</p>
                            {setup && (
                                <div className="pc-storage-options">
                                    <button type="button" disabled={busy} onClick={() => void choose('appdata')}>
                                        <strong>系统用户目录（推荐）</strong>
                                        <span>{setup.appDataDir}</span>
                                    </button>
                                    <button type="button" disabled={busy} onClick={() => void choose('portable')}>
                                        <strong>便携目录（EXE 同级）</strong>
                                        <span>{setup.portableDir}</span>
                                    </button>
                                    <button type="button" disabled={busy} onClick={() => void choose('custom')}>
                                        <strong>自选文件夹…</strong>
                                        <span>打开系统文件夹选择器指定位置</span>
                                    </button>
                                </div>
                            )}
                        </>
                    )}
                    {error && <p role="status">{error}</p>}
                </div>
            </div>
        </div>
    );
}
