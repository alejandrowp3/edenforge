import { useSyncExternalStore } from "react";
import { hostedPrefix } from "./hosted-share";

function subscribeHash(callback: () => void) {
  window.addEventListener("hashchange", callback);
  window.addEventListener("popstate", callback);
  return () => {
    window.removeEventListener("hashchange", callback);
    window.removeEventListener("popstate", callback);
  };
}
const getSnapshot = () => {
  const hash = window.location.hash;
  return hash.startsWith("#collection") || hash.startsWith(hostedPrefix)
    ? hash
    : "";
};
const getServerSnapshot = () => null;

/** The shared-snapshot fragment in the URL ("" when absent, null during server rendering). */
export const useShareFragment = () =>
  useSyncExternalStore(subscribeHash, getSnapshot, getServerSnapshot);
