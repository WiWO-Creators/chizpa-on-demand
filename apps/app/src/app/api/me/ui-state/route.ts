import { mergeUiState, uiStateSchema } from "@/lib/account";
import { authed, parseBody } from "@/lib/api";

/** Fusiona claves en el estado de UI del usuario. */
export const PATCH = authed(async ({ req, session }) => {
  const patch = await parseBody(req, uiStateSchema);
  return { uiState: await mergeUiState(session.user.id, patch) };
});
