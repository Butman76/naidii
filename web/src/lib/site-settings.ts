import type PocketBase from "pocketbase";

// Единственная строка настроек сайта: site_settings — обычная коллекция,
// приложение договаривается держать в ней одну запись (см.
// pb_migrations/1755000014_site_settings.js). Из всех полей фронт реально
// использует только флаг рекламы ниже; остальные (project_name, payment_mode
// и т.д.) остаются заделом и не читаются.
//
// ads_disabled — «рубильник» из /admin → «Реклама» (см. PartnerAdsTab.tsx):
// true полностью скрывает бегущую ленту партнёрских баннеров на всех
// страницах, не удаляя сами баннеры.

// Читаем первую попавшуюся запись: если строки нет или поле пустое — считаем
// рекламу включённой. Это безопасный дефолт: отсутствие настройки не должно
// внезапно скрывать ленту, которая и так показывается (старое поведение).
export async function readAdsDisabled(pb: PocketBase): Promise<boolean> {
  const records = await pb.collection("site_settings").getFullList({ perPage: 1 });
  return records[0]?.ads_disabled === true;
}

// Пишем в существующую строку — создавать вторую нельзя, site_settings
// читается как singleton. Строку всегда сеет миграция 1755000014, поэтому
// её отсутствие — это ошибка данных, а не ожидаемая ситуация.
export async function writeAdsDisabled(pb: PocketBase, disabled: boolean): Promise<void> {
  const records = await pb.collection("site_settings").getFullList({ perPage: 1 });
  const record = records[0];
  if (!record) throw new Error("Строка настроек сайта (site_settings) не найдена.");
  await pb.collection("site_settings").update(record.id, { ads_disabled: disabled });
}
