import { redirect } from "next/navigation";
import { getUiState } from "@/lib/account";
import { listBrands } from "@/lib/brands";
import { activeTeamId, requirePageSession } from "@/lib/session";

/** Entrada: abre la última marca usada del equipo activo o el selector. */
export default async function Home() {
  const session = await requirePageSession();
  const teamId = await activeTeamId(session);
  const [brands, uiState] = await Promise.all([listBrands(teamId), getUiState(session.user.id)]);
  const last = brands.find((brand) => brand.id === uiState.lastBrandId);
  if (last) redirect(`/workspace/${last.id}/socials`);
  redirect("/brands");
}
