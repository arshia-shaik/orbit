import { useSyncExternalStore } from "react";

const noop = () => () => {};
/** True after hydration (theme-dependent UI must not render differently on the server). */
export const useMounted = () => useSyncExternalStore(noop, () => true, () => false);
