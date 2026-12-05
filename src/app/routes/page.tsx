import { Suspense } from "react";
import ResolveWorkspace from "@/modules/routing/components/ResolveWorkspace";
export default function Page() { return <Suspense fallback={null}><ResolveWorkspace /></Suspense>; }
