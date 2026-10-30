# F4-06 Pilot Hazırlık Doğrulama Sonuçları

Tarih: 2026-10-30. Tüm çalışan/kurum kayıtları sentetikti. API solver E2E, geçici PostgreSQL 18.6 kümesi (port 55435) ve geçici Redis (port 56380) üzerinde çalıştı; mevcut geliştirme veritabanı `55434` salt-okunur hata verdiği için kullanılmadı. Bu ölçümler pilot/production kapasite garantisi değildir.

## Sonuç

- F4-06 API solver E2E: **2/2 geçti** — F2-11 sentetik performans/güvenlik senaryoları ve iki F4-06 kurum profilinde tam Generate → Review → Manual Edit → Validate → Publish → New Revision → PDF/XLSX akışı.
- Web Playwright pilotla ilgili grup: **17/17 geçti** — auth/workspace, personel, izin/uygunluk, vardiya ihtiyacı, geçici personel ve export RBAC.
- API unit: geçti. Web unit: **77/77 geçti**. API typecheck, web typecheck, API build ve Clean Architecture sınır taraması geçti.
- Profil fixture testi: **1/1 geçti**.
- API'nin tüm integration dosyaları: **31/45 geçti, 14 başarısız**. Bu nedenle tüm API integration suite'i yeşil kabul edilmedi.

## Solver yük ölçümü

F2-11 çıktısı, aynı geçici ortamda sentetik örneklerle:

- 20 çalışan / 30 gün / 90 vardiya: FEASIBLE; tek çalıştırma solver ~30.5 sn.
- 50 çalışan / 31 gün / 93 vardiya: OPTIMAL; tek çalıştırma solver ~20.1 sn.
- Altı ölçek koşusunda p95: toplam uçtan uca ~50.7 sn, kuyruk bekleme ~30.8 sn, solver ~30.5 sn.
- 9 solver process örneğinde toplam CPU ~137.7 sn, tepe RSS ~194.1 MB.
- İmkânsız kapasite: INFEASIBLE; geçici hata tekrar denemesi başarıyla tamamlandı.

Bu değerler tek yerel makinede ve küçük örneklemle alındı; hastane ortamı için SLO sayılmaz. Özellikle eşzamanlı 20/50 personel işlerinde p95 kuyruk gecikmesi pilot kullanıcıya gösterilmelidir.

## Kalan engel

Mevcut integration suite'teki 14 başarısızlığın örnekleri, workspace oluşturma outbox payload'ının `defaultDepartmentId` eklemesini beklemeyen assertion, otomatik oluşturulmuş varsayılan birimle aynı isimde birim ekleyen test fixture'ları ve cleanup sırasında `Department_organizationId_fkey` RESTRICT ihlalidir. Bu test altyapısı uyumsuzluğu pilot öncesi ayrı ele alınmalıdır. Hiçbir test gerçek veriye karşı koşturulmadı.

Yerel kurulumdaki geçici PostgreSQL/Redis hizmetleri doğrulamadan sonra kapatıldı; mevcut uygulama veritabanında değişiklik yapılmadı.
