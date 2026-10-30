# F4-09 — Veri envanteri ve erişim matrisi (TASLAK)

**Tarih:** 2026-10-30  
**Durum:** Teknik inceleme / hukukçu ve kurum veri sorumlusu onayı bekleniyor.  
**Kapsam:** Mevcut NestJS/Prisma, Next.js, Redis/BullMQ, Python solver ve PDF/XLSX. Veri aktarım kanalları, gerçek altyapı ve üçüncü taraf hizmetler işletime alınmadan ayrıca doğrulanmalıdır.

## İncelenen kod kanıtları

- `apps/api/prisma/schema.prisma`: User, Session, RefreshToken, WorkspaceMembership, Employee/Skill, LeaveRequest, Availability, ExternalPerson, TemporaryStaffingRequest, ShiftInstance, Assignment, ScheduleRevision, GenerationJob, SolverInputSnapshot, AuditEvent, OutboxEvent.
- `apps/api/src/modules/tenancy/domain/access-policy.ts`: OWNER, SCHEDULER, VIEWER grant listesi.
- `apps/api/src/modules/tenancy/application/workspace-access.service.ts`: üyelik, aktiflik, tenant ve permission doğrulaması.
- `apps/api/src/modules/scheduling/presentation/schedule-export.controller.ts`: schedule:read ve schedule:export; no-store/nosniff/referrer policy.
- `apps/api/src/modules/scheduling/infrastructure/prisma-schedule-export.ts`: workspace scoped export ve yalnız dosya SHA-256/boyut/revision meta verisi audit.
- `apps/api/src/modules/scheduling/application/published-roster.service.ts`: yayınlanmış takvim okumasında personel adı ve dış görevlendirme adının yer alması.
- `apps/api/src/modules/temporary-staffing/infrastructure/prisma-temporary-staffing-persistence.ts`: external person displayName, sourceUnitLabel, status, transactional audit.

## Kişisel veri işleme envanteri

| Veri / model | Tipik alanlar | Amaç | Risk ve sınıflandırma notu | Önerilen erişim |
|---|---|---|---|---|
| User/Session/RefreshToken | email, passwordHash, tokenHash, zaman damgası | Giriş, hesap ve oturum güvenliği | Kimlik/iletişim bilgisi; hash'ler de güvenlikle ilgili gizli veri | Hesap sahibi + yetkili kimlik servisi; token/hash hiçbir roster export'una girmez |
| WorkspaceMembership | userId, organizationId, role | Yetki | Kurum ve kullanıcı ilişkisinin ifşası | İlgili tenant yöneticisi, auth katmanı |
| Employee/EmployeeSkill | ad soyad, meslek, FTE, aktiflik, beceri, birim | Nöbet planlama | Personel verisi; beceri/meslek bilgisi bağlamına göre hassas olabilir | OWNER/SCHEDULER yönetim; VIEWER için ölçülü takvim görünürlüğü kararı gerekli |
| LeaveRequest | kişi, tarih, izin türü, durum, karar veren | İzin ve mazeret planlama | **İzin/mazeret kayıtları sağlık veya diğer özel nitelikli verileri dolaylı açığa çıkarabilir**; serbest metinde teşhis istenmemeli | Yönetici/planlayıcı; VIEWER erişimi ayrıca sınırlandırılmalı |
| Availability | kişi, uygunsuzluk, tercih, ağırlık | Uygunluk ve tercihler | Personelin özel yaşam düzenine dair çıkarımlar | Yönetici/planlayıcı; tercihler sadece gerekli bağlamda |
| Shift/Schedule/Assignment/Revision | vardiya, tarih, kişi ataması, durum, geçmiş | Planlama, tarihçe, yayın | Çalışma düzeni ve kişi ilişkisi | Rol bazlı; published export yalnız schedule:export |
| TemporaryStaffingRequest/ExternalPerson | displayName, sourceUnitLabel, tarihler, nedeni, UNVERIFIED | Geçici görevlendirme | Başka kuruma ait kişi bilgisi; **sourceEmployeeId veya başka tenant kaydıyla eşleştirme yok** | Sadece hedef tenant yetkileri ve gereken UI |
| SolverInputSnapshot/GenerationJob | kurallar, personel durumları, tercih, solver sonucu, hash | Otomatik çözüm | Yüksek yoğunlukta personel/izin verisi; şifreli snapshot saklama | Yalnız worker yetkili akışı; payload kuyruk/log mesajına yazılmamalı |
| AuditEvent/OutboxEvent | actorId, tenant, action, aggregateId, requestId, payload | İzlenebilirlik/idempotency | Kimliği dolaylı bağlayabilir; audit immutable tutulma ihtiyacı | Operasyon/audit için ayrı yetki; herkese açık genel liste olmasın |
| PDF/XLSX | isim, vardiya, dış görevli, revizyon | İndirilebilir çizelge | Hassas **türetilmiş kopya**; indirildikten sonra kontrol işletmeciye geçer | OWNER/SCHEDULER; indirme audit ve no-store; kurumsal dağıtım prosedürü |

İzin kaydı için teşhis, sağlık raporu veya serbest metin mazeret alanı toplanmamalıdır; planlama için mümkün olan en az durum/tarih bilgisi kullanılmalıdır. İzin kaydının veya bağlamının sağlık durumunu açığa çıkarıp çıkarmadığı kurumun amaç ve veri içeriği temelinde ayrıca sınıflandırılır; yalnız “izin” adı otomatik olarak özel nitelikli veri demek değildir. Gerçek sağlık verisi girilecekse m.6 şartları ve özel nitelikli veri önlemleri hukuk ve güvenlik onayı olmadan varsayılmaz.

**Belirsizlikler:** Gerçek saklama lokasyonu, altyapı sağlayıcıları, yedeklerin lokasyonu, e-posta hizmeti, analitik hizmetleri, alt işleyenler, hukuki gerekçe ve saklama süreleri sözleşme incelemesiyle belirlenmelidir. Yasal saklama süreleri burada varsayılmaz.

## Mevcut uygulama erişim matrisi (koddan)

| İşlev | OWNER | SCHEDULER | VIEWER | Diğer tenant | Oturumsuz |
|---|---|---|---|---|---|
| Workspace yönetimi | İzinli | Yasak | Yasak | Yasak | 401 |
| Personel yönetimi | İzinli | İzinli | Yasak | Yasak | 401 |
| Schedule okuma | İzinli | İzinli | İzinli | Yasak | 401 |
| Çizelge edit/generate | İzinli | İzinli | Yasak | Yasak | 401 |
| Yayınlama | İzinli | Yasak | Yasak | Yasak | 401 |
| PDF/XLSX export | İzinli | İzinli | Yasak | Yasak | 401 |
| Geçici görevlendirme okuma | İncelenmiş testte izinli | Role-policy kontrolü gerekir | Mevcut testte izinli | Yasak | 401 |
| Audit kaydı oluşturma | Yalnız izinli işlemle | Yalnız izinli işlemle | Okuma harici export yok | Yasak | Yasak |

Erişim denetim izi, ayrı ve sınırlı erişimli iş/audit kanalında şu minimumu tutmalıdır: actor ve tenant referansı, kaynak türü/opaque ID, işlem/izin sonucu, UTC zamanı ve request/correlation ID. Ham request/response, kişi adı, izin açıklaması, e-posta, token veya çizelge gövdesi tutulmaz. Güvenlik amaçlı operasyon logu ve metrikler tenant/personel/actor kimliği taşımaz. Audit ve silme/imha kanıtı da kişisel veri içerebilir; yalnızca yetkili inceleme rolüne açılır ve kurumun süre kararına göre ayıklanır.

**ÖNEMLİ:** Yukarıdaki 'izinli' kodun genel rol policy'sini belirtir; tüm controller'ların uçtan uca doğrulandığı anlamına gelmez. Başka tenant erişimi bazı endpoint'lerde 403, resource lookup'ta 404 olabilir; her birini ayrıca test edin.

Bu tablo mevcut erişimi gösterir, en az yetki hedefini değil. Özellikle `VIEWER` şu an personel adları ve geçici personel gösterim adı içerebilen schedule:read yanıtlarını görebilir; izin/uygunluk read endpoint'leri de aynı permission'ı kullanıyorsa hassas durum bilgisini açığa çıkarabilir. Kurum veri sorumlusu bu görünürlüğü açıkça onaylamalı; onay yoksa ayrı alan/işlem izni ve redakte DTO tasarımı yapılmadan pilot açılmamalıdır.

## Kritik privacy gap / karar kapıları

1. VIEWER, `published-roster.service.ts` içinde personel fullName ve external displayName görebilir. Hastane onayıyla bu görünürlük sınırı netleştirilmeli; gerekirse daha düşük ayrıntılı bir DTO uygulanmalı.
2. İzin/mazeret türü özel nitelikli veriye işaret edebilir; tüm personelin görebildiği UI için tür yerine nöbet bakımından 'Uygun değil' özeti düşünülmeli.
3. Audit/outbox payload için **allowlist** kullanılmalı; işlem loglarına body, email, isim, token, serbest metin konmamalı.
4. PDF/XLSX dağıtımı, tarayıcı cache dışında kurumsal cihaz/çıktı/e-posta kanalı için prosedür gerektirir.
5. Solver snapshot, yedek ve object storage için şifreleme anahtarı rotasyonu/silme politikası gereklidir.
6. İlgili kişinin veri talebi tenant çapraz erişim olmaksızın kimlik doğrulaması ve yetkili kurum onayıyla ele alınmalıdır.

## Saklama / silme / anonimleştirme karar matrisi

| Kategori | Öneri (otomatik ürün silme değil) | Blokaj |
|---|---|---|
| Aktif personel/izinler | İhtiyaç bitince kurumun saklama politikasına göre gözden geçir | Kurum, hukuki sebep ve yasal zorunluluk onayı |
| Published revisions/assignments | Önce bütünlük, veri minimizasyonu ve erişim sınırı; keyfi DELETE yok | Mevzuata uygun saklama/anonimleştirme stratejisi |
| Audit/outbox | Tamper-evident olay zincirini koru, payload minimizasyonu ve erişim sınırı | Süre ve ayıklama prosedürüne hukuk/onay |
| Session/refresh | Süresi dolan kayıtlar için güvenli TTL/rotation planı | Logout/revocation davranışı test edilmeden purge yok |
| Solver snapshot | Mevcut şifreli saklama/retention mekanizmasını değerlendir | Key rotation, backup kopyaları ve audit doğrulaması |
| PDF/XLSX kopyası | İç uygulama yeni dosyayı kalıcı depolamasın; indirilen kopyalarda kurum sorumluluğu | Dış dağıtım ve silme prosedürü |
| Backups | Envanterli, şifreli, erişim kontrollü retention ve restore | Yasal saklama ve felaket kurtarma kararları |

Saklama süresi “çizelge yayımlandı” veya “audit immutable” gerekçesiyle sınırsız olmaz. Kurum her kategori için amaç, hukuki sebep, azami saklama ölçütü ve silme/yok etme/anonimleştirme yöntemini belirler. İşleme şartları kalktığında silme talebi m.11/13 ve ilgili imha Yönetmeliği kapsamında değerlendirilir; published revision, yedek ve audit için istisna varsa gerekçesi, erişim daraltması ve sona erme tarihi yazılı olmalıdır. İmha işlemi ve sonucu kayıt altına alınır; Yönetmelikteki asgari saklama süresi hukukça teyit edilir.

Resmî kaynaklar (30.10.2026 kontrolü):
- Veri sorumlusu/işleyen rollerinin fiili amaç ve araç kararlarına göre tespiti (2020/71): https://www.kvkk.gov.tr/Icerik/6874/2020-71
- Aydınlatma yükümlülüğü: https://www.kvkk.gov.tr/Icerik/2033/Aydinlatma-Yukumlulugu-
- 2026/347 İlke Kararı (aydınlatma ve açık rıza metinleri ayrı): https://www.kvkk.gov.tr/Icerik/8710/veri-sorumlulari-tarafindan-acik-riza-ve-aydinlatma-metinlerinin-ayri-ayri-duzenlenmesi-gerektigi-hakkinda-kisisel-verileri-koruma-kurulunun-18-02-2026-tarihli-ve-2026-347-sayili-ilke-kararina-iliskin-kamuoyu-duyurusu
- Özel nitelikli kişisel veriler, güncel 2025 rehberi: https://www.kvkk.gov.tr/Icerik/8183/Ozel-Nitelikli-Kisisel-Verilerin-Islenmesine-Iliskin-Rehber
- Silme/yok etme/anonimleştirme Yönetmeliği: https://www.kvkk.gov.tr/Icerik/5441/KISISEL-VERILERIN-SILINMESI-YOK-EDILMESI-VEYA-ANONIM-HALE-GETIRILMESI-HAKKINDA-YONETMELIK
- İlgili kişi başvurusu ve en geç 30 günlük cevap süresi: https://www.kvkk.gov.tr/Icerik/2046/Ilgili-Kisiler-Tarafindan-Yapilan-Basvurularin-Cevaplanmasi-Yukumlulugu
