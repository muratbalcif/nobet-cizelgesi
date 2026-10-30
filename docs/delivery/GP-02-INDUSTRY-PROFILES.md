# GP-02 — Sektör Profili ve Kurum Oluşturma

**Tarih:** 2026-10-30 · **Durum:** Kod eklendi, migration/build/integration/E2E çalışma sonucu henüz doğrulanmadı. **Production NO-GO.**

## Uygulanan tasarım

- Yeni `IndustryProfile` tablosu: sektöre ait `code`, `displayName`, `version`, `active` alanları.
- `Organization.industryProfileId` **nullable** FK, `ON DELETE RESTRICT`. Var olan kurumların satırları/ID'leri ve tüm yayınlanmış revision, assignment, outbox ve audit kayıtları aynen kalır.
- Yeni migration `20261030210000_gp_02_industry_profiles`: yalnız tablo + indeks + nullable kolon + FK + sentetik katalog başlangıç değerleri ekler; geçmiş migration dosyaları değiştirilmedi. **Bu migration burada çalıştırılmadı.**
- Katalog: `HEALTHCARE` (Sağlık), `SECURITY` (Güvenlik), `PUBLIC_SERVICES` (Kamu), `MANUFACTURING` (Üretim), `RETAIL_SERVICES` (Hizmet/Perakende), `CUSTOM` (Diğer). Sonradan kataloğa aktif kod eklemek Prisma enum değişikliği gerektirmez.
- Mevcut sağlık workspace'lerinde `industryProfileId=NULL` ise **yalnız okuma tarafında** `industryCode='HEALTHCARE'` döner. Sessiz DB update/backfill yok.
- Yeni workspace oluşturma API: `organizationName` + `industryCode` + `unitName` + `timezone`. Eski `hospitalName` korunur; `industryCode` yoksa `HEALTHCARE`. Farklı iki isim birlikte gönderilirse `ORGANIZATION_NAME_CONFLICT`.
- Seçilen sektör `WorkspacePersistence` üzerinden transaction içinde **aktif katalog kaydı** olarak kontrol edilir. Tahmini/arbitrary kod ve inactive profil reddedilir. OWNER quota, tenant membership, default department, trial subscription ve audit/outbox aynı transaction'da kalır.
- `GET /v1/workspaces/industries` oturum gerektiren, yalnız aktif profil kodu ve başlığını döndüren katalog endpoint'idir. Next BFF yalnız GET için allowlist'e ekledi.
- Web kurum oluşturma formu sektorü API'den listeler. Endpoint geçici erişilemezse bilinen seçenekler görüntülenebilir, backend her seçimi yeniden denetler. Bu yaklaşım UI'da eski/inactive seçenek görüntülenmesine neden olabilir; kullanıcıya uygun Türkçe hata göstermeyi GP-06 kapsamında iyileştirin.
- API list/detail/dashboard `industryCode` sunar, eski frontend response alanları korunur.
- **ÖNEMLİ:** GP-02 sadece sektör kimliğidir. Meslek, ShiftNeedRule ve Solver V2 hâlâ sağlık enumları kullanır. Sağlık dışı sektörlerde **tam nöbet oluşturma henüz desteklenmiş değildir**. GP-03/04/05 tamamlanana dek bu sektörlerde üretime hazır planlama vaadinde bulunmayın.

## İzole test matrisi

| Test | İstenen | Bu oturum |
|---|---|---|
| `prisma validate/generate`, API + Web typecheck/build | PASS | Çalıştırılmadı |
| Yeni geçici PostgreSQL 16 üzerinde migrate deploy | PASS | Çalıştırılmadı |
| Önceki migration setinden sentetik, veri koruyan upgrade | PASS | Çalıştırılmadı |
| Legacy NULL profile sağlık fallback | HEALTHCARE | Kodlandı; DB testi eksik |
| Eski `hospitalName` payload | 201 + HEALTHCARE | Entegrasyon assertion'ı eklendi |
| Yeni SECURITY `organizationName` | 201 + SECURITY | Entegrasyon assertion'ı eklendi |
| Rastgele sektör, çelişen iki isim | Reddedilir | Entegrasyon assertion'ı eklendi |
| Foreign tenant workspace detayına erişim | 403 | Entegrasyon assertion'ı eklendi |
| Playwright sektör dropdown | SECURITY seçilip listelenir | E2E senaryosu eklendi |
| API sektör kataloğu auth + BFF allowlist | Yalnız oturum açmış kullanıcı | Mock ve route eklendi, test koşumu yok |
| Assignment/revision/audit/solver V2 checksum | Hiçbir değişiklik | Kod bu tablolara dokunmadı; DB kanıtı yok |

## Test komutları — yalnız sentetik/veri atılabilir DB

```bash
git pull --ff-only
npm ci
npm run typecheck --workspace @nobet/api
npm run build --workspace @nobet/api
npm run typecheck --workspace @nobet/web
npm run build --workspace @nobet/web
node --test apps/api/test/gp02-industry-migration.test.cjs

# Yalnız izole, F4-01 preflight'ı geçen sentetik PostgreSQL 16:
# export DATABASE_URL='postgresql://.../nobet_gp02_test?schema=public'
npm run db:preflight
npx prisma migrate deploy --schema apps/api/prisma/schema.prisma
npm run db:check-integrity
npm run test:integration --workspace @nobet/api
npm run test:e2e --workspace @nobet/web -- --grep "workspace|sector"
```

Normal geliştirici `nobet` DB'yi, staging/prod DB'yi veya gerçek hastane verisini bu migration denemesinde kullanma. Değişiklikleri yalnız izole DB üzerinde test et; her testin sonucu rapora sonradan kanıtla eklenmeli.

## GP-03 hazırlığı

Sıradaki iş, `JobCategory` ve tenant scoped `Employee.jobCategoryId` / `ShiftNeedRule.jobCategoryId` alanları için **dual-read/dual-write** geçişidir. Sektör seçmek tek başına eski `Profession` enum'unu silmez veya sağlık dışı solver uyumluluğu oluşturmaz.
