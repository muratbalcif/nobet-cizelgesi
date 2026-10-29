# F3-06 Taslak, Revizyon ve Geçmiş Yönetimi Tasarımı

## Amaç

Birim kullanıcıları çizelge revizyonlarının geçmişini görebilmeli, iki revizyonu karşılaştırabilmeli ve yayımlanmış bir çizelgeden güvenle yeni taslak çıkarabilmelidir. Yayımlanmış revizyonlar değiştirilemez tarihsel kayıt olarak kalır.

## Mevcut durum ve karar

ADR-003'e göre her revizyon kendi vardiya ve atamalarını taşır; yayımlanmış revizyon değiştirilemez. API'de workspace RBAC, audit/outbox transaction, sayfalı revizyon listesi ve yayımlanmış revizyondan taslak fork'u bulunuyor. F3-06, karşılaştırma endpoint'i, revision metadata/change summary ve geçmiş arayüzünü tamamlar.

Her iki revizyon aynı workspace ve schedule içinde aranır. Karşılaştırma vardiya ve atama anlık görüntülerinden salt okunur hesaplanır; sonuç kalıcılaştırılmaz. Fork işleminde yeni vardiya DB kimlikleri üretildiği için aynı vardiyanın revizyonlar arasında eşleşmesi adına `ShiftInstance.logicalShiftId` eklenir. Eski satırlar `id` değeriyle backfill edilir; fork bu değeri korur. RuleSetVersion doğrudan revizyondaki FK'den; snapshotHash ve generationJobId ilgili solver snapshot/job kayıtlarından; aktörler revision audit kayıtlarından; tarihler revision alanlarından döndürülür. İlk revizyon için revision düzeyinde audit olayı eklenir. Eski kayıtlarda bulunmayan metadata `null` kalır.

## Yaklaşımlar

1. **İstek sırasında diff (seçilen):** İki immutable revision yüklenip vardiya/atama farkları hesaplanır. Tek doğruluk kaynağı revision snapshot'larıdır; additive logical ID migration'ı fork'lar arasında aynı vardiyayı eşler.
2. **Persist edilmiş diff:** Her revizyon için diff saklanır. Okuma hızlıdır ancak ek migration, backfill ve her yazma yolunda senkronizasyon gerektirir; kopya verinin drift riski vardır.

İlk yaklaşım seçildi; diff tekrar eden veri olarak saklanmaz ve tenant kapsamı her sorguda korunur.

## Kapsam

- Sayfalı revision listesi: parent, status, version, dates, RuleSetVersion, snapshot hash, generation job, aktör/timestamp metadatası ve parent'a göre kısa değişiklik özeti.
- `GET .../revisions/compare?baseRevisionId=...&targetRevisionId=...`: aynı schedule içindeki iki revision için eklenen/kaldırılan/değişen vardiya ve atama farkları ile sayısal özet.
- Var olan yayımlanmış revision fork endpoint'i korunur; yeni taslak yeni revisionId alır, kural sürümünü ve vardiya/atama görüntüsünü kaynak revizyondan kopyalar.
- Türkçe revizyon geçmişi UI'si, iki revizyon seçimi, fark özeti ve edit yetkisi olan kullanıcı için yayımlanmış kaydı kopyalayıp taslak açma eylemi.
- Tüm okuma/yazmalar workspace membership guard ile; karşılaştırma `schedule:read`, fork `schedule:edit` yetkisiyle korunur.
- Her state change, fork ve ilk revizyon audit/outbox transaction sınırında kalır.

## Güvenlik ve uyumluluk

- Cross-tenant schedule/revision kimlikleri bilgi sızdırmadan reddedilir.
- Dış personel ve `UNVERIFIED_EXTERNAL` uyarıları mevcut takvim görünümünde korunur; karşılaştırma geçici personeli doğrulanmış gibi sunmaz.
- Snapshot hash değerleri eşleşen revision/job ilişkisine göre sunulur; kişisel veri ya da solver snapshot içeriği geçmiş API'sinden açılmaz.
- Published revision ve alt kayıtlarına hiçbir karşılaştırma/kopyalama işlemi yazmaz.
- Migration yalnızca stable vardiya lineage ID'si ekler ve var olan satırları backfill eder; kayıt silmez veya yayınları değiştirmez.

## Doğrulama

Unit testleri diff ve metadata sunum kurallarını; PostgreSQL entegrasyon testleri pagination, RBAC/tenant izolasyonu, fork, audit transaction ve immutable yayınları; web unit/E2E testleri karşılaştırma ve geçmiş akışını kapsar.
