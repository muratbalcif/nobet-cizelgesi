# F4-01 — PostgreSQL migration güvenliği ve yükseltme prosedürü

**Durum: KOD DENETİMİ YAPILDI / TEST KANITI BEKLENİYOR / PRODUCTION NO-GO.**
Tarih: 2026-10-30. Dal: `feat/healthcare-mvp-foundation`.
Bu işlemde production/development DB bağlantısı yapılmadı; gerçek `_prisma_migrations` satırları veya mevcut volume içerikleri okunmadı. Bilgiler repo dosyaları ile F3-12 raporundaki tarihsel kanıttan gelir.

## Kaynak analizi

F3-12 raporunda 22 migration'ın sentetik, ayrı PostgreSQL DB üzerine sıfırdan uygulanması, `prisma migrate status` ve diff'in temiz olması kayıtlıdır. **Bu kanıt F4-11 son migration'ını kapsamıyor.** Güncel migration klasöründe 24 sürümlü dizin vardır (migration_lock.toml hariç).

Tarihsel istisna:
- `20261029190000_schedule_revision_logical_shift_id` mevcut dosyasının SHA-256 değeri `eba7629fe157bba9fe4968f7343d7fb75f8ebc55b38673da9ae7c61789a9a805`.
- Eski geliştirici veritabanı için önceki denetim belgesinde `ceebb575a697bc76b0c2573a51f892b06d1ef55bc86b1297380fbc598a36857b` değeri kodda referans alınmıştır; gerçek DB satırı **bu görevde doğrulanmadı**.
- Erken eklenmiş unique index daha sonra `20261030110001_shift_logical_revision_unique` migration'ına taşındı. İkinci migration checksum'u `201efa032246a6e67aa33122b01ee258a6f3ecfa702440e68d369b860732ad14` olarak kodda kayıtlıdır.
- **Uygulanmış migration dosyalarını geri yazma/değiştirme veya `_prisma_migrations` satırlarını manuel güncelleme yok.** İstisna ancak adları/checksum'ları birebir eşleştiğinde, bağımlı migration uygulanmışsa, tekil indeks ve tenant ilişkileri gerçekten doğrulandığında, yedek/izole yükseltme/onay sonrasında `ALLOW_KNOWN_MIGRATION_DRIFT=1` ile kullanılabilir. Normalde fail-closed davranılır.
- F4-11: `20261030170000_f4_11_subscription_foundation` migration'ı `WorkspaceSubscription`, `BillingUsageCounter` ve `BillingWebhookReceipt` tablolarını ve benzersiz indeksleri **ekler**, mevcut kişisel verileri güncellemez. Adı nedeniyle F2-07 generation correlation migration'ından önce sıralanır; ön bağımlılık yoktur. Old workspace'lere otomatik abonelik yaratılmaz.
- `20261030190000_workspace_default_department` daha eski personelin NULL `departmentId` değerini varsayılan birimle dolduran **veri dönüşümüdür**. F3 raporundaki 'veri dönüştüren migration yok' ifadesini yeni zincire genellemeyin. İleri yükseltmede kaç satırın değişeceği önceden raporlanmalı.

## Yeni salt-okunur kontroller

`npm run db:preflight`:
- `ShiftInstance` yoksa ya da lineage kolonları henüz gelmediyse veri silmeden bilgilendirir.
- İki kolon mevcutsa `(revisionId,logicalShiftId)` tekrarını tespit eder ve migration'ı durdurur.

`npm run db:check-integrity` (yalnız migration tamamlandıktan sonra):
- `_prisma_migrations` içindeki unresolved/failed, repo dışında uygulanmış, eksik ve checksum değişmiş migration'ları yakalar.
- Bilinen tarihsel istisna **varsayılan reddedilir**; açık çevre değişkeni ve kanıt gerekir.
- Tenant FK'ler, shift unique index ve F4-11 billing unique indeksleri kontrol edilir.
- Published revision pointer'ın aynı tenant/schedule içinde `PUBLISHED` revizyona bağlı olduğu doğrulanır.
- Assignment → Revision/Shift/Employee tenant ve revision ilişkileri denetlenir.
- Audit/outbox `eventId` tekrarları ve geçersiz indeksler denetlenir.
- Rapor kişi adı, nöbet içeriği, token veya kayıt dökümü yazmaz.

## GO / NO-GO işlem sırası

1. Uygulama kodunu tek immutable commit'e sabitle. DB host/DB adı/schema ve yedek hedefini operatörce doğrula.
2. F4-08 prosedürüyle **şifreli, offsite yedek ve gerçek izole restore kanıtı** sağla. Yedek salt alınmış olması yeterli değildir.
3. Üretime dokunmadan migration dosyaları ile eski DB `_prisma_migrations` geçmişini **salt-okunur** karşılaştır. Hatalı/checksum drift varsa dur.
4. Aynı sürümden alınmış ve **sadece sentetik veri içeren** upgrade fixture veya onaylı erişimi izole edilmiş kopya üzerinde: `npm run db:preflight` → `prisma migrate deploy` → `prisma migrate status` → `db:check-integrity` → `prisma migrate diff`. Güncel DB'yi doğrudan test DB olarak kullanma.
5. `Employee`, `LeaveRequest`, `Schedule`, `ScheduleRevision`, `Assignment`, `AuditEvent`, `OutboxEvent` tablolarının önce/sonra sayıları ve kayıt kimlikleri karşılaştırılmalı. `departmentId` backfill davranışı ayrıca doğrulanmalı. Published revision pointer değişmemeli.
6. İki ayrı sentetik tenant için çapraz tenant erişimi ve snapshot/assignment ilişkisi kontrol edilmeli.
7. Yalnız bütün kanıtlar PASS, operatör onayı ve geri dönüş planı varsa production migration uygulanabilir. Bu asistan oturumu böyle bir onay **vermez**.

### Örnek yalnız test ortamı komutları

```bash
# Ön koşul: ŞİFRESİZ/GERÇEK VERİ İÇERMEYEN, mevcut nobet DB'den bağımsız
# localhost bağlantılı disposable PostgreSQL 16 test veritabanı oluşturulmuş olmalı.
export DATABASE_URL='postgresql://TEST_USER:TEST_PASS@127.0.0.1:TEST_PORT/nobet_f401_test?schema=public'
npm ci
npx prisma generate --schema apps/api/prisma/schema.prisma
npm run db:preflight
npx prisma migrate deploy --schema apps/api/prisma/schema.prisma
npx prisma migrate status --schema apps/api/prisma/schema.prisma
npm run db:check-integrity
npm run db:test-integrity
npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel apps/api/prisma/schema.prisma --exit-code
```

**Dikkat:** `migrate deploy` yalnızca ayrılmış test DB'yi değiştirir. Bu komutları geliştirici veya production bağlantı dizesiyle rastgele çalıştırmayın.

### Eski şemadan yükseltme doğrulaması

Temiz install yerine ayrıca **iki aşamalı test** gerekli:
- Önce `20261030170000_f4_11_subscription_foundation` öncesi kod/migration setini disposable DB'de kurup sentetik tenant, personel, izin, revision, yayımlama ve audit verisi oluştur.
- Yedek/SQL satır kimliği ve checksum özeti al; yeni kodun migration setiyle `migrate deploy` yap.
- F4-11 tabloları, indeksleri ve eski kayıtların korunmasını kontrol et.
- Tarihsel checksum uyuşmazlığı bulunan ikinci bir test varyantını ayrıca kur; otomatik çözüm değil, önce reddetme ardından kontrollü ve belgeli istisnayı doğrula.
- Bu oturumda böyle bir eski fixture veya PostgreSQL runtime bulunmadığından **upgrade testi yapılmadı**.

## İstisna ve başarısız migration prosedürü

- Başarısızlık anında DB'yi reset/drop/truncate etme, migration geçmişini `UPDATE` ile değiştirme.
- Yeni yazma isteklerini kapat, uygulama sürümünü sabitle, migration hata detayını gizli operasyon loguna al, `migrate status`/salt-okunur catalog sorgularıyla ayrımı belirle.
- `prisma migrate resolve --applied` veya `--rolled-back` sadece gerçek DB şeması ve migration geçmişi birebir kanıtlandığında, iki kişi incelemesinden sonra, imzalı change kaydıyla kullanılabilir; **bu görev böyle bir komutu otomatik çalıştırmaz**.
- Şema kısmen değişmişse destructive rollback yerine veri koruyan yeni forward-fix migration hazırla, izole DB'de test et.
- Gerekli kurtarma: F4-08 doğrulanmış şifreli yedeği yalnız izole restore hedefinde doğrula, onaylı servis kurtarma runbook'u izle. Mevcut production DB üzerinde burada restore/rollback çalıştırma.

## Kabul kanıtları

| Kabul | Sonuç |
|---|---|
| Repo migration klasörü / F3-12 / F4-11 incelemesi | Yapıldı |
| Eski checksum gerçek _prisma_migrations'dan doğrulandı | **Hayır** |
| Temiz güncel DB migrate deploy | **Çalıştırılmadı** |
| Eski DB'den ileri upgrade fixture | **Çalıştırılmadı** |
| Migration drift/foreign key/unique index/pointer/audit ek kontrolleri | Kodlandı; DB'de doğrulanmadı |
| Güncel unit/integration testleri | **Çalıştırılmadı** |
| Production verilerine müdahale | **Yapılmadı** |

**Release kararı: NO-GO** — F4-01 ancak hem temiz kurulum hem de mevcut verilerden yükseltme kanıtları, veri bütünlüğü ve exception onayı doğrulandığında kapatılabilir.
