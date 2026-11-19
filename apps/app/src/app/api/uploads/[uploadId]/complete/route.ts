import { authed } from "@/lib/api";
import { completeUpload } from "@/lib/library";

type Params = { uploadId: string };

/** Confirma que el archivo llegó al bucket y lo agrega a la Library. */
export const POST = authed<Params>(async ({ params, session }) => {
  return { asset: await completeUpload(session.user.id, params.uploadId) };
});
