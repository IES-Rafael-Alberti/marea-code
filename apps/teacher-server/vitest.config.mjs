import process from "node:process";

import { createPackageVitestConfig } from "@marea/test-config";

// Local days are tested in one zone with daylight saving. It is set here, in the process that
// starts the test workers, because a worker thread (as Stryker runs every test file) cannot
// change the zone itself: `vi.stubEnv("TZ", …)` only works where each file has its own process.
process.env.TZ = "Europe/Madrid";

export default createPackageVitestConfig();
