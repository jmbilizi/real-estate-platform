import type request from 'supertest';

type Api = ReturnType<typeof request>;

/** Opens or closes a category for providers through the staff API, as an Admin would. */
export async function setOpenForProviders(
  app: Api,
  adminHeaders: Record<string, string>,
  slug: string,
  open: boolean,
): Promise<string> {
  const list = await app.get('/services/staff/categories').set(adminHeaders);
  const row = (list.body.categories as { id: string; slug: string; updatedAt: string }[]).find(
    (c) => c.slug === slug,
  );
  if (!row) throw new Error(`No category ${slug}. Did the migrations run?`);
  const changed = await app
    .patch(`/services/staff/categories/${row.id}`)
    .set(adminHeaders)
    .send({ updatedAt: row.updatedAt, openForProviders: open });
  if (changed.status !== 200) throw new Error(`Category ${slug} did not change: ${changed.status}`);
  return row.id;
}

/** The id of a category, from the public list. */
export async function categoryId(app: Api, slug: string): Promise<string> {
  const list = await app.get('/services/categories');
  const all = (
    list.body.categories as { id: string; slug: string; children: { id: string; slug: string }[] }[]
  ).flatMap((c) => [c, ...c.children]);
  const row = all.find((c) => c.slug === slug);
  if (!row) throw new Error(`No category ${slug}.`);
  return row.id;
}
