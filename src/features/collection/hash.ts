import { useSyncExternalStore } from "react";

function subscribeHash(callback: () => void) {
  window.addEventListener("hashchange", callback);
  window.addEventListener("popstate", callback);
  return () => {
    window.removeEventListener("hashchange", callback);
    window.removeEventListener("popstate", callback);
  };
}
const getSnapshot = () =>
  window.location.hash.startsWith("#collection") ? window.location.hash : "";
const getServerSnapshot = () => null;

/** The shared-snapshot fragment in the URL ("" when absent, null during server rendering). */
export const useShareFragment = () =>
  useSyncExternalStore(subscribeHash, getSnapshot, getServerSnapshot);
