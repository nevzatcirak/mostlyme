import { z } from "zod";

// Our Content-Security-Policy forbids eval, which zod would otherwise probe for.
// Import z from here in shared code, so this runs before the first schema is made.
z.config({ jitless: true });
export { z };
