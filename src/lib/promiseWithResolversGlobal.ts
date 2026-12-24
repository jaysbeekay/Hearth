// Importing this adds Promise.withResolvers to the current page or worker
// where the browser lacks it. For a module that must have it before the
// next import runs (pdfWorker.ts).
import { ensurePromiseWithResolvers } from "@/lib/promiseWithResolvers";

ensurePromiseWithResolvers();
