/// <reference path="../pb_data/types.d.ts" />

// Глобальный «рубильник» баннерной рекламы: одна галочка в /admin →
// «Реклама» (см. PartnerAdsTab.tsx) полностью скрывает бегущую ленту
// партнёрских баннеров на всех страницах сайта (PartnerAdsCarousel.tsx
// выводится на главной, /specialists и /services), не удаляя сами баннеры —
// их можно вернуть, сняв галочку.
//
// Храним в singleton-коллекции site_settings (см. 1755000014_site_settings.js),
// т.к. это настройка всего сайта, а не свойство отдельного баннера.
// ads_disabled = false у уже существующей строки после миграции даёт старое
// поведение (реклама показывается), поэтому существующие записи не трогаем —
// bool-поле без значения читается как false.
migrate((app) => {
  const collection = app.findCollectionByNameOrId("site_settings")
  collection.fields.add(new Field({ name: "ads_disabled", type: "bool" }))
  return app.save(collection)
}, (app) => {
  const collection = app.findCollectionByNameOrId("site_settings")
  collection.fields.removeByName("ads_disabled")
  return app.save(collection)
})
