# F4-10 Yönetici Dostu UX Uygulama Planı

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mevcut API ve sayfaları koruyarak yöneticiye ilk kurulum rehberi, sade kural dili ve erişilebilir izin takvimi sağlamak.

**Architecture:** Kurulum durumu mevcut dashboard `missingDefinitions` alanından sunum katmanında türetilir. İzin ve kural işlemleri mevcut client API çağrılarını kullanır; backend ve DB değişikliği yoktur.

**Tech Stack:** Next.js App Router, React, TypeScript, Tailwind CSS, Playwright, Node test runner.

**Spec:** `docs/superpowers/specs/2026-10-30-f4-10-manager-friendly-ux-design.md`

## Global Constraints

- Mevcut özellikleri kaldırma veya backend sözleşmesini değiştirme.
- Published revision ve mevcut veriler değişmeden kalmalı.
- Silme, onaylama ve yayımlama kullanıcı onayı olmadan tetiklenmemeli.
- Workspace/RBAC ve ADR-009 UNVERIFIED görünürlüğü korunmalı.
- Tüm test verileri sentetik olmalı.

## Review Focus

- Dashboard boş tanım birleşimleri doğru adım durumuna dönüşmeli — onboarding Playwright.
- Viewer ekranında kurulum bağlantıları var olsa da hiçbir yazma yetkisi sağlamamalı — mevcut read-only E2E regresyonu.
- İzin dialog’u Escape, focus restore ve başarıda ekran okuyucu duyurusunu desteklemeli — availability Playwright.
- Mobil takvimde erişilebilir tarih düğmeleri taşmamalı — 320px Playwright görünümü.
- Kural ekranı sadeleşirken sürümleme/checksum geçmişi ve kesin çalışma koşulları kalmalı — rule settings Playwright.

---

### Task 1: Dashboard kurulum rehberi

**Files:**
- Modify: `apps/web/src/components/dashboard/workspace-dashboard.tsx`
- Modify: `apps/web/app/(protected)/app/layout.tsx`
- Modify: `apps/web/src/components/workspaces/workspace-switcher.tsx`
- Modify: `apps/web/src/components/auth/logout-button.tsx`
- Test: `apps/web/test/e2e/auth-workspace.spec.ts`
- Test: `apps/web/test/e2e/mock-api.ts`

- [x] Rehberin adım sırası, durum rozetleri ve ilgili sayfa linkleri için başarısız Playwright testlerini yaz.
- [x] Playwright testlerini çalıştır; eksik onboarding rehberi nedeniyle başarısız olduklarını doğrula.
- [x] `missingDefinitions` alanından Hastane/birim, Personel, Vardiya türleri, Kurallar ve Çizelge adımlarını çıkaran erişilebilir rehber ekle. Son adım yalnızca `/app/cizelge` bağlantısıdır.
- [x] Tamamlanma durumlarını ve role-based salt-okunur görünümü E2E regresyonlarıyla doğrula.

### Task 2: Kural ekranı dil ve hiyerarşisi

**Files:**
- Modify: `apps/web/src/components/policies/rule-settings.tsx`
- Test: `apps/web/test/e2e/rule-settings.spec.ts`

- [x] Temel ayarların görünürlüğünü, ileri ayarların kapalı gelişini ve checksum geçmişini kontrol eden E2E testi ekle.
- [x] Testi çalıştırıp eksik isteğe bağlı ayarlar grubunda başarısız olduğunu doğrula.
- [x] Denge ağırlıkları ve yetkinlik koşullarını “İsteğe bağlı ayarlar” altında sadeleştir.
- [x] Playwright kural sürümleme akışını çalıştır.

### Task 3: İzin takvimi dialog erişilebilirliği ve geri bildirim

**Files:**
- Modify: `apps/web/src/components/availability/availability-calendar.tsx`
- Create: `apps/web/src/components/ui/feedback-state.tsx`
- Modify: `apps/web/src/components/ui/ui-states.test.tsx`
- Modify: `apps/web/src/components/scheduling/schedule-calendar.tsx`
- Modify: `apps/web/src/components/scheduling/schedule-calendar-mobile.tsx`
- Modify: `apps/web/src/components/scheduling/schedule-assignment-editor.tsx`
- Test: `apps/web/test/e2e/availability.spec.ts`

- [x] Escape kapatma, dialog focus/restore, üç izin etiketi, başarı bildirimi ve renk kontrastı için E2E testi ekle.
- [x] Yeni testleri çalıştır; eksik başlangıç odağında başarısız olduğunu doğrula.
- [x] Dialog focus trap davranışını ve ortak başarı/onay bekliyor `role=status` bileşenini ekle.
- [x] 320px ve 768px takvim görünümünün taşmadığını doğrula; izin kararı kullanıcı tıklaması gerektiriyor.

### Task 4: Regresyon ve son doğrulama

**Files:**
- Modify only files above unless a focused test fixture adjustment is required.

- [x] Playwright onboarding, availability, rule settings ve schedule calendar testlerini çalıştır (tam suite: 43/43).
- [x] `apps/web` unit suite (81/81), typecheck ve production build çalıştır.
- [x] `git diff --check` ve `git status --short` ile değişiklikleri gözden geçir; önceki F4-02 kullanıcı değişikliklerini koru.
- [x] Gerçek komut/sonuç, değişen dosyalar, API/migration etkisi ve kalan test/UX risklerini raporla.
