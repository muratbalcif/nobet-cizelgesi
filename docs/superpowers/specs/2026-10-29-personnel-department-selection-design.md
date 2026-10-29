# Personel Birim Seçimi Tasarımı

## Amaç

Personel formunda çalışılan alt birim serbest metin yerine, mevcut çalışma alanı birimlerinden seçilsin. Listede olmayan birim formdan eklenebilsin. Yetkinlik etiketleri ayrı bir alan olarak kalsın.

## Yaklaşımlar

1. **Mevcut Department modelini kullanmak (önerilen):** Çalışma alanı kapsamındaki birimleri listeleyen ve yeni birim ekleyen tenant korumalı API eklenir. Personel tek bir `departmentId` seçer. Mevcut model bunu zaten destekler; veri tabanı migration'ı gerekmez.
2. **Yetkinlik ve birimi tek etiket listesinde toplamak:** Serbest metin/etiket olarak kaydetmek kolay görünür; ancak çalışma birimi ve yetkinliği birbirine karıştırır, `Department` ilişkisini ve birim bazlı raporları kullanışsız bırakır. Seçilmedi.

## Davranış

- Personel ekleme/düzenleme formu çalışma alanının birimlerini API'den yükler.
- Birim seçimi isteğe bağlıdır; varsayılan olarak “Birim geneli” seçeneği bulunur.
- “Birim ekle” ile yeni ad girilir ve API mevcut çalışma alanında benzersiz olacak şekilde Department oluşturur. Başarılı olunca yeni birim seçili hale gelir.
- Yeni Department ekleme yalnızca merkezi RBAC tarafından `staff:manage` yetkisi bulunan workspace üyesine açıktır. Workspace kimliği path ve üyelik guard'ından gelir; body'den alınmaz.
- Çalışma alanları arası birim okuma/değiştirme mümkün olmaz. Oluşturma transaction içinde audit/outbox kaydı üretir.
- Yetkinlik etiketi alanı mevcut serbest etiket davranışında kalır.

## Kapsam ve kısıtlar

- Personel başına tek alt birim seçimi korunur; multi-department personel ilişkisi bu işin kapsamında değildir.
- `Department` tablosu zaten mevcut olduğu için Prisma migration gerekmez.
- API, aynı-origin proxy allowlist, form yükleme/kaydetme akışı, unit/integration ve E2E testleri güncellenir.
- Mevcut personel ve çalışma alanı verileri değişmeden kalır.

## Kabul ölçütleri

- Var olan birim seçilip personele atanabilir.
- Yeni birim formdan eklenir ve personel kaydıyla ilişkilendirilir.
- Aynı çalışma alanında aynı isimli ikinci birim güvenli biçimde reddedilir.
- Yetkisiz ve başka çalışma alanına ait istekler reddedilir.
