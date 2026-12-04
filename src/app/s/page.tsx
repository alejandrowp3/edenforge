import type { Metadata } from "next";
import demo from "../../../public/data/characters.v1.json";
import { AppShell } from "../../components/app-shell";
import { demoPath } from "../../features/catalog/schema";

export const metadata: Metadata = {
  title: "Shared collection",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function SharedPage() {
  return (
    <AppShell hostedOnly reference={{ url: demoPath, version: demo.version }} />
  );
}
