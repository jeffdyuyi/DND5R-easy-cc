package com.nogubird.easycc;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.system.Os;
import android.system.StructStatVfs;
import android.util.AtomicFile;
import androidx.activity.result.ActivityResult;
import androidx.documentfile.provider.DocumentFile;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;

/** App-private resource files or user-selected SAF directory; no broad storage permission. */
@CapacitorPlugin(name = "ResourceFiles")
public class ResourceFilesPlugin extends Plugin {
    private static final Object LOCK = new Object();
    private static final String VERSION = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
    private static final String PREFS = "easycc_resource_storage";
    private static final String KEY_TREE_URI = "tree_uri";

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private String savedTreeUri() {
        return prefs().getString(KEY_TREE_URI, null);
    }

    private DocumentFile customRoot() throws Exception {
        String uriStr = savedTreeUri();
        if (uriStr == null || uriStr.isEmpty()) return null;
        DocumentFile tree = DocumentFile.fromTreeUri(getContext(), Uri.parse(uriStr));
        if (tree == null || !tree.exists() || !tree.canWrite())
            throw new java.io.IOException("自选存储目录不可用，请重新选择或恢复默认目录");
        DocumentFile dir = tree.findFile("resource-versions");
        if (dir == null) dir = tree.createDirectory("resource-versions");
        if (dir == null || !dir.isDirectory())
            throw new java.io.IOException("无法在自选目录创建 resource-versions");
        return dir;
    }

    private File root() throws Exception {
        File root = new File(getContext().getFilesDir(), "resource-versions");
        if (!root.isDirectory() && !root.mkdirs()) throw new java.io.IOException("无法创建资料目录");
        return root;
    }

    private void validateName(String name) {
        if (name == null || (!name.equals("active.json") && !name.matches(VERSION + "\\.json")))
            throw new IllegalArgumentException("无效资料文件名");
    }

    private AtomicFile file(PluginCall call) throws Exception {
        String name = call.getString("name");
        if (name == null || !name.matches(VERSION + "\\.json"))
            throw new IllegalArgumentException("无效资料文件名");
        return new AtomicFile(new File(root(), name));
    }

    private String readTextInternal(String name) throws Exception {
        validateName(name);
        DocumentFile custom = customRoot();
        if (custom != null) {
            DocumentFile doc = custom.findFile(name);
            if (doc == null || !doc.exists()) return null;
            try (InputStream in = getContext().getContentResolver().openInputStream(doc.getUri());
                 ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                if (in == null) throw new java.io.IOException("无法读取自选目录文件：" + name);
                byte[] buf = new byte[8192];
                int len;
                while ((len = in.read(buf)) != -1) out.write(buf, 0, len);
                return out.toString(StandardCharsets.UTF_8.name());
            }
        }
        AtomicFile af = new AtomicFile(new File(root(), name));
        try { return new String(af.readFully(), StandardCharsets.UTF_8); }
        catch (java.io.FileNotFoundException missing) {
            if (af.getBaseFile().exists()) throw missing;
            return null;
        }
    }

    private void writeTextInternal(String name, String text) throws Exception {
        validateName(name);
        DocumentFile custom = customRoot();
        if (custom != null) {
            DocumentFile doc = custom.findFile(name);
            if (doc == null) doc = custom.createFile("application/json", name);
            if (doc == null) throw new java.io.IOException("无法在自选目录创建文件：" + name);
            try (OutputStream out = getContext().getContentResolver().openOutputStream(doc.getUri(), "wt")) {
                if (out == null) throw new java.io.IOException("无法写入自选目录文件：" + name);
                out.write(text.getBytes(StandardCharsets.UTF_8));
                out.flush();
            }
            if (!text.equals(readTextInternal(name)))
                throw new java.io.IOException("自选目录写入后核对失败");
            return;
        }
        AtomicFile target = new AtomicFile(new File(root(), name));
        FileOutputStream stream = null;
        try {
            stream = target.startWrite();
            stream.write(text.getBytes(StandardCharsets.UTF_8));
            stream.getFD().sync();
            target.finishWrite(stream);
            stream = null;
            if (!text.equals(new String(target.readFully(), StandardCharsets.UTF_8)))
                throw new java.io.IOException("资料写入后核对失败");
        } catch (Exception error) {
            if (stream != null) target.failWrite(stream);
            throw error;
        }
    }

    @PluginMethod
    public void read(PluginCall call) {
        synchronized (LOCK) {
            try {
                String name = call.getString("name");
                if (name == null || !name.matches(VERSION + "\\.json"))
                    throw new IllegalArgumentException("无效资料文件名");
                JSObject result = new JSObject();
                String text = readTextInternal(name);
                result.put("text", text == null ? org.json.JSONObject.NULL : text);
                call.resolve(result);
            } catch (Exception error) { call.reject("原生资料读取失败", error); }
        }
    }

    @PluginMethod
    public void write(PluginCall call) {
        synchronized (LOCK) {
            try {
                String name = call.getString("name");
                if (name == null || !name.matches(VERSION + "\\.json"))
                    throw new IllegalArgumentException("无效资料文件名");
                String text = call.getString("text");
                if (text == null) throw new IllegalArgumentException("缺少资料内容");
                new org.json.JSONObject(text);
                writeTextInternal(name, text);
                call.resolve();
            } catch (Exception error) {
                call.reject("原生资料写入失败", error);
            }
        }
    }

    @PluginMethod
    public void active(PluginCall call) {
        synchronized (LOCK) {
            try {
                String text = readTextInternal("active.json");
                String version = text == null ? null : new org.json.JSONObject(text).getString("version");
                if (version != null && !version.matches(VERSION)) throw new java.io.IOException("活动版本无效");
                JSObject result = new JSObject();
                result.put("version", version == null ? org.json.JSONObject.NULL : version);
                call.resolve(result);
            } catch (Exception error) { call.reject("活动版本读取失败", error); }
        }
    }

    @PluginMethod
    public void activate(PluginCall call) {
        synchronized (LOCK) {
            try {
                String version = call.getString("version");
                String expected = call.getString("expected");
                if (version == null || !version.matches(VERSION) || (expected != null && !expected.matches(VERSION)))
                    throw new IllegalArgumentException("无效版本号");
                if (readTextInternal(version + ".json") == null)
                    throw new java.io.FileNotFoundException("待激活版本不存在");
                String currentText = readTextInternal("active.json");
                String current = currentText == null ? null : new org.json.JSONObject(currentText).getString("version");
                if (!java.util.Objects.equals(expected, current)) throw new IllegalStateException("活动版本已变化");
                writeTextInternal("active.json", new org.json.JSONObject().put("version", version).toString());
                call.resolve();
            } catch (Exception error) {
                call.reject("资料版本激活失败", error);
            }
        }
    }

    @PluginMethod
    public void discard(PluginCall call) {
        synchronized (LOCK) {
            try {
                String name = call.getString("name");
                if (name == null || !name.matches(VERSION + "\\.json"))
                    throw new IllegalArgumentException("无效资料文件名");
                String activeText = readTextInternal("active.json");
                String active = activeText == null ? null : new org.json.JSONObject(activeText).getString("version");
                if ((active + ".json").equals(name)) throw new IllegalStateException("不能删除活动版本");
                DocumentFile custom = customRoot();
                if (custom != null) {
                    DocumentFile doc = custom.findFile(name);
                    if (doc != null && doc.exists() && !doc.delete())
                        throw new java.io.IOException("无法删除自选目录暂存文件：" + name);
                } else {
                    file(call).delete();
                }
                call.resolve();
            } catch (Exception error) { call.reject("暂存版本清理失败", error); }
        }
    }

    @PluginMethod
    public void storageInfo(PluginCall call) {
        synchronized (LOCK) {
            try {
                DocumentFile custom = null;
                String treeUri = savedTreeUri();
                if (treeUri != null && !treeUri.isEmpty()) {
                    try { custom = customRoot(); } catch (Exception ignored) { custom = null; }
                }
                long used = 0L;
                int count = 0;
                long usable = root().getUsableSpace();
                long total = root().getTotalSpace();
                if (custom != null) {
                    for (DocumentFile f : custom.listFiles()) {
                        String n = f.getName();
                        if (f.isFile() && n != null && n.endsWith(".json")) {
                            used += Math.max(0L, f.length());
                            count++;
                        }
                    }
                    try (ParcelFileDescriptor pfd = getContext().getContentResolver().openFileDescriptor(custom.getUri(), "r")) {
                        if (pfd != null) {
                            StructStatVfs stat = Os.fstatvfs(pfd.getFileDescriptor());
                            usable = stat.f_bavail * stat.f_frsize;
                            total = stat.f_blocks * stat.f_frsize;
                        }
                    } catch (Exception ignored) {}
                } else {
                    File[] files = root().listFiles();
                    if (files != null) {
                        for (File f : files) {
                            if (f.isFile() && f.getName().endsWith(".json")) {
                                used += f.length();
                                count++;
                            }
                        }
                    }
                }
                JSObject result = new JSObject();
                result.put("usableSpaceBytes", usable);
                result.put("totalSpaceBytes", total);
                result.put("usedByResourcesBytes", used);
                result.put("fileCount", count);
                result.put("customDirectory", treeUri == null ? org.json.JSONObject.NULL : treeUri);
                call.resolve(result);
            } catch (Exception error) { call.reject("读取存储信息失败", error); }
        }
    }

    @PluginMethod
    public void prune(PluginCall call) {
        synchronized (LOCK) {
            try {
                Set<String> keep = new HashSet<>();
                keep.add("active.json");
                JSArray requested = call.getArray("keep");
                if (requested != null) {
                    for (int i = 0; i < requested.length(); i++) {
                        String item = requested.optString(i, null);
                        if (item != null && !item.isEmpty()) keep.add(item);
                    }
                }
                // Always protect active version manifest and all files it references.
                String activeText = readTextInternal("active.json");
                if (activeText != null) {
                    String activeVer = new org.json.JSONObject(activeText).optString("version", null);
                    if (activeVer != null && activeVer.matches(VERSION)) {
                        String manifestName = activeVer + ".json";
                        keep.add(manifestName);
                        String manifestText = readTextInternal(manifestName);
                        if (manifestText != null) {
                            org.json.JSONObject refs = new org.json.JSONObject(manifestText).optJSONObject("references");
                            if (refs != null) {
                                Iterator<String> keys = refs.keys();
                                while (keys.hasNext()) {
                                    String refFile = refs.optString(keys.next(), null);
                                    if (refFile != null) keep.add(refFile);
                                }
                            }
                        }
                    }
                }
                int deleted = 0;
                long freed = 0L;
                DocumentFile custom = customRoot();
                if (custom != null) {
                    for (DocumentFile f : custom.listFiles()) {
                        String n = f.getName();
                        if (f.isFile() && n != null && n.matches(VERSION + "\\.json") && !keep.contains(n)) {
                            long len = Math.max(0L, f.length());
                            if (f.delete()) { deleted++; freed += len; }
                        }
                    }
                } else {
                    File[] files = root().listFiles();
                    if (files != null) {
                        for (File f : files) {
                            String n = f.getName();
                            if (f.isFile() && n.matches(VERSION + "\\.json") && !keep.contains(n)) {
                                long len = f.length();
                                if (f.delete()) { deleted++; freed += len; }
                            }
                        }
                    }
                }
                JSObject result = new JSObject();
                result.put("deletedCount", deleted);
                result.put("freedBytes", freed);
                call.resolve(result);
            } catch (Exception error) { call.reject("旧版本清理失败", error); }
        }
    }

    @PluginMethod
    public void chooseDirectory(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try { startActivityForResult(call, intent, "chosenDirectory"); }
        catch (Exception error) { call.reject("无法打开目录选择器", error); }
    }

    @ActivityCallback
    private void chosenDirectory(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject res = new JSObject();
            res.put("status", "cancelled");
            call.resolve(res);
            return;
        }
        Uri uri = result.getData().getData();
        try {
            int flags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
            getContext().getContentResolver().takePersistableUriPermission(uri, flags);
            prefs().edit().putString(KEY_TREE_URI, uri.toString()).apply();
            JSObject res = new JSObject();
            res.put("status", "selected");
            res.put("treeUri", uri.toString());
            call.resolve(res);
        } catch (Exception error) {
            call.reject("保存自选目录权限失败", error);
        }
    }

    @PluginMethod
    public void clearDirectory(PluginCall call) {
        synchronized (LOCK) {
            prefs().edit().remove(KEY_TREE_URI).apply();
            call.resolve();
        }
    }
}
