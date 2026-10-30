# Üyelik ve kurum onboarding akışı — 2026-10-30

**Branch:** `feat/healthcare-mvp-foundation`  
**Durum:** UI ve oturum iyileştirmeleri commit edildi; CI/E2E başarıları henüz doğrulanmadı. **Production NO-GO.**

## Hedef akış

1. **Kayıt:** E-posta, en az 12 karakter parola ve parola doğrulama. Sunucu tekrar kayıt olup olmadığını ifşa etmez; 202 jenerik sonuç korunur.
2. **E-posta doğrulama:** Kayıt sonrası 24 saatlik doğrulama bağlantısı açıklanır. Kullanıcı süresi dolduğunda login ekranından tekrar bağlantı isteyebilir. API yanıtta adresin kayıtlı olup olmadığını açıklamaz.
3. **Giriş:** Yalnız e-posta doğrulanmış kullanıcı oturum açabilir. Mevcut HTTP-only access/refresh cookie, rotasyon ve rate limiting mekanizması değişmez.
4. **İlk kurum:** Kullanıcının workspace üyeliği yoksa genel amaçlı sektör, kurum, birim ve saat dilimi seçimi gösterilir. Kurum oluşturma aynı transaction içinde üyelik, başlangıç birimi, sağlık geriye uyumluluğu ve 14 günlük deneme kaydını oluşturur.
5. **Yeni çalışma alanı seçimi:** Oluşturulan kurumun kimliği `refreshSession(preferredWorkspaceId)` ile dönen güncel üyelik listesinde doğrulanır; var ise aktif workspace seçilir. Eski/stale session listesine dayanarak seçim yapılmaz.
6. **İlk planlama kurulumu:** Dashboard personel → vardiya türleri → planlama kuralları → çizelge hazırlama adımlarını, tamamlanan ve eksik tanımlardan hesaplar. OWNER rolüne deneme aboneliği ve kullanım özeti gösterilir.
7. **Abonelik:** Canlı ödeme ve checkout etkin değildir. Kullanıcıya ödeme bilgisi alınmadığı net açıklanır; plan limitleri backend'de uygulanır.

## Şu an uygulanmayan, ayrı özellik gerektiren üyelik yolları

- **Ekip daveti ve kabul:** OWNER/SCHEDULER/VIEWER için tek kullanımlık, süreli, e-posta adresine ve tenant'a bağlı invitation modeli / atomik kabul endpoint'i henüz yok. Personel kaydı uygulama giriş hesabı değildir; bu iki kavram birbirine karıştırılmamalı.
- **Mevcut kuruma katılım:** Bir kişi ancak yetkili davet akışı tamamlandığında katılmalıdır. Herhangi bir e-posta domainine göre otomatik tenant üyeliği veya davetsiz rol yükseltme yapılmamalı.
- **Yasal metin onayı:** F4-09 taslak metinlerin yayınlanması ve versiyonlanmış açık rıza/aydınlatma kayıtları tamamlanmadığından kayıt formuna sahte/bağlantısız şartlar onayı eklenmedi.
- **Abonelik yükseltme:** Ödeme sağlayıcısı ve ticari sözleşmeler seçilene kadar ödeme toplama kapalıdır.
- **Kurulum verisi kalıcılığı:** Formun refresh sonrasında server-side devam edebilmesi için opsiyonel onboarding state modeli sonraki aşamada planlanmalı. Mevcut kurum oluşturma işlemi atomiktir; yarım transaction saklanmaz.

## Güvenlik şartları

- Doğrulanmamış e-posta ile login reddedilir.
- Resend isteği account enumeration yapmaz; var/yok sonucunda aynı yanıt, rate-limit.
- Yeni çalışma alanı seçimi yalnız backend'in döndürdüğü membership ID listesine göre yapılır.
- Başka tenant'ın personelini/aboneliğini, kurum kodu bildiği için kullanıcı göremez.
- Sağlık dışı sektörlerde GP-05 feature flag varsayılan kapalı kalır.
- Canlı PostgreSQL üzerinde reset/drop/truncate veya seed yapılmadı.

## Eklendi / güncellendi

- `apps/web/src/components/auth/register-form.tsx`: parola eşleştirme, adım göstergesi, doğrulama ekranı, güvenli yeniden gönderme ve login bağlantısı.
- `apps/web/src/components/auth/login-form.tsx`: doğrulanmamış hesabın durumunu ifşa etmeyen resend kurtarma.
- `apps/web/src/components/auth/verify-email-content.tsx`: doğrulama sonrası kuruma geçiş anlatımı.
- `apps/web/src/components/auth/session-provider.tsx`: `refreshSession(preferredWorkspaceId)`.
- `apps/web/src/components/workspaces/create-workspace-form.tsx`: sektör/deneme üyeliği açıklaması ve yeni workspace seçimi.
- `apps/web/app/(auth)/login/page.tsx`, `apps/web/app/(protected)/app/page.tsx`: sağlık odaklı dilin kurum/sektör tarafsız hale getirilmesi.
- `apps/web/test/e2e/auth-workspace.spec.ts`, `apps/web/test/e2e/mock-api.ts`: form, verification recovery ve onboarding E2E.

## Kabul testleri — bu oturumda koşulmadı

| Senaryo | Beklenen |
|---|---|
| Güçlü parola ve confirmation eşleşmesi | Kayıt 202 ve genel açıklama |
| Confirmation yanlış | API isteği yapılmaz |
| Aynı e-posta yeniden kayıt | Kullanıcı varlığı ifşa edilmez |
| Doğrulanmamış giriş | 401 / güvenli Türkçe yönlendirme |
| 24 saatlik token süresi dolunca resend | Yeni bağlantı isteği ve rate-limit |
| Doğrulama sonrası giriş | `/app` |
| İlk kez giriş | Kurum/sektör onboarding ekranı |
| Sağlık seçimi | Legacy sağlık uyumluluğu |
| Güvenlik/üretim seçimi | Doğru sektör kodu |
| Yeni kurumun aktif seçilmesi | Güncel oturum workspace ID |
| Owner / Scheduler / Viewer | Tenant RBAC ve abonelik görünürlüğü |
| Abonelik oluşturma | Deneme aktif, canlı ödeme kapalı |

Çalıştırılacak kontroller:
```bash
npm run typecheck --workspace @nobet/web
npm run build --workspace @nobet/web
npm run test:e2e --workspace @nobet/web -- --grep 'registration|verification|workspace|guided'
```
Üretim veya mevcut development DB üzerinde migration/test işlemleri yapılmaz. Mock / disposable test ortamı kullanılmalıdır.

## Sonraki güvenli sprint

**INV-01 — Kurum ekibi davetleri:** `WorkspaceInvitation` (tenantId, normalized email, intended role, one-time token hash, expiresAt, acceptedAt, revokedAt, invitedBy), OWNER endpoint, e-posta doğrulama zorunluluğu, pending invite yönetimi, atomic idempotent acceptance ve RBAC/cross-tenant tests. Personel kartı ile `User` hesabı ayrı varlıklar olarak kalır.
