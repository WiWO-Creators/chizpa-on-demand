import { redirect } from "next/navigation";

/** `/workspace/:brandId` abre la vista por defecto (Socials). */
export default async function WorkspaceIndex({ params }: { params: Promise<{ brandId: string }> }) {
  const { brandId } = await params;
  redirect(`/workspace/${brandId}/socials`);
}
