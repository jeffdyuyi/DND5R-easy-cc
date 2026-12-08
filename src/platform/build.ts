/** Android and PC are separate bundled targets; the browser build keeps its existing behavior. */
export const IS_ANDROID_BUILD = import.meta.env.MODE === 'android';
export const IS_PC_BUILD = import.meta.env.MODE === 'pc';
export const IS_NATIVE_BUNDLE = IS_ANDROID_BUILD || IS_PC_BUILD;
