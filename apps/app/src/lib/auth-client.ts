"use client";
import { createAuthClient } from "better-auth/react";
import { inferAdditionalFields, magicLinkClient, organizationClient } from "better-auth/client/plugins";
import type { auth } from "./auth";

export const authClient = createAuthClient({
  plugins: [inferAdditionalFields<typeof auth>(), organizationClient(), magicLinkClient()],
});
