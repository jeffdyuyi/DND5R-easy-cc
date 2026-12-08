import { IS_NATIVE_BUNDLE } from '../../platform/build';
import * as web from './documentStore';
import { nativeSourceStore, readNativeDocuments } from '../../platform/nativeSourceStore';
import type { SourceDocument } from './model';
import type { DocumentRetirement } from './sourceDocument';

export const readDocument = (repository: SourceDocument['repository'], path: string) =>
    IS_NATIVE_BUNDLE ? nativeSourceStore.readDocument(repository, path) : web.readDocument(repository, path);
export const saveDocuments = (documents: SourceDocument[], retire?: DocumentRetirement) =>
    IS_NATIVE_BUNDLE ? nativeSourceStore.saveDocuments(documents, retire) : web.saveDocuments(documents, retire);
export const readDocuments = async () =>
    IS_NATIVE_BUNDLE ? (await readNativeDocuments()).documents.filter(doc => doc.active !== false) : web.readDocuments();
