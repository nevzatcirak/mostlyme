<p align="center"><img src="docs/images/banner.png" alt="MostlyMe: whoami komutuna “çoğu benim, gerisi yapay zekâ” diye cevap veren terminal" width="100%"></p>

<h1 align="center">MostlyMe</h1>

<p align="center"><b>Çoğu sensin. Gerisi yapay zekâ.</b></p>

<p align="center"><b>CV'n sorulara cevap veremez. Ajanın verebilir.</b><br>
Seni temsil eden, söylediklerini kanıta dayandıran ve kime ne anlatacağını bilen bir yapay zekâ ajanını kendi sunucunda kur.</p>

<p align="center"><a href="README.md">English</a> · <b>Türkçe</b></p>

> [!NOTE]
> **Proje yolun başında.** Bugün kurabilir, kendini anlatabilir, ziyaretçilerin sohbet etmesine ve yapay zekâ asistanlarının MCP ile seni sormasına izin verebilirsin. Konuşmaları okuyabilir, yenilerinden haberdar olabilirsin. Sırada ajanlar arası görüşme var. Ayrıntılar [yol haritasında](#yol-haritası).

## Hızlı başlangıç

Node.js'in güncel bir LTS sürümü (22.12 veya üstü) yeterli, veritabanı gerekmez.

```bash
git clone https://github.com/nevzatcirak/mostlyme.git
cd mostlyme
npm install && npm run build && npm start
```

http://localhost:3000/admin adresini aç ve terminaldeki kurulum kodunu gir. Gerisini sihirbaz sorar. Ziyaretçiler http://localhost:3000 adresinde yalnızca asistanı görür.

<details>
<summary><b>Docker ve Postgres ile çalıştır</b></summary>

```bash
echo "POSTGRES_PASSWORD=$(openssl rand -hex 16)" > .env
docker compose up -d --build
docker compose logs app     # kurulum kodunu gösterir
```

Sunucuda `.env` dosyasına `PUBLIC_URL=https://alan.adin` ekle ve 3000 portunun önüne HTTPS sağlayan bir proxy koy. Paneli internete kapalı tutmak için [Dışarıya yalnızca asistan](#dışarıya-yalnızca-asistan) bölümüne bak.
</details>

## Kurulum

1. **İsim ver.** Önerilen isim “Mostly” ve kendi adın. İstediğin ismi verebilirsin.
2. **GitHub veya Google ile giriş yap.** İlk giren hesap kurulumun sahibi olur.
3. **Modelleri bağla.** Ana modelin yanına isteğe bağlı küçük ve yedek model ekleyebilirsin.
4. **Repoları seç.** Her repo, kimin görebileceğini belirleyene kadar gizli kalır.

Hepsini sonradan yönetim panelinden değiştirebilirsin.

## Kendini anlat

1. **Kaynak ekle.** CV veya LinkedIn PDF'i, kendi notların, Medium yazıların ve görünür yaptığın repolar.
2. **Bilgileri incele.** Bilgiler gruplar halinde gelir ve her birinin alındığı cümleyi görebilirsin. Kaynakta geçmeyen alıntılar ve isimler sana gelmeden elenir. Alıntının bilgiyi gerçekten destekleyip desteklemediğine sen karar verirsin. **Harita**, bulunanların birbirine nasıl bağlandığını gösterir. Oradan bir kaydı kaldırabilir veya türünü değiştirebilirsin. Medium hesapları ve repolar elle ya da zamanlı olarak yeniden okunabilir.
3. **Kimin göreceğini seç.** Herkes, giriş yapanlar, davetliler veya hiç kimse.

**Bağlantılarını** da ekle: LinkedIn, GitHub, X, Medium ya da kendi siten. Her birini kimin göreceğini ayrı seçersin. Ziyaretçiler bunları asistan sayfasında görür, asistan da soran olduğunda verir. Medium profilinde tek bir işaretle son yazıların da okunur: başlık, tarih ve adres Medium'dan gelir, modelin her yazının ne hakkında olduğunu ekler ([ADR 0008](docs/adr/0008-links-and-articles.md)).

**Sosyal medya hesapları.** Profesyonel bir Instagram hesabını kendi anahtarınla bağlayabilirsin. Hesabın varlığını, paylaşımlarını ve sayılarını kimin göreceğine ayrı ayrı karar verirsin. MCP anahtarınla gizli olanlar dahil hepsini sorabilirsin. Ayrıntılar: [ADR 0011](docs/adr/0011-accounts.md). Hesap her gün okunur; `analyze_account` bağladığın yapay zekâ asistanına neyin, ne zaman ve kimde işe yaradığını verir, o da sana öneride bulunur ([ADR 0012](docs/adr/0012-account-analysis.md)).

Bir repoyu sonradan gizlersen yalnızca ona dayanan her şey de kaybolur. Başka bir kaynağın da desteklediği bilgi kalır; onu kaldırmak için bilginin kendisini gizle.

## Ziyaretçiler soru sorabilsin

**Paylaşım** bölümünden asistan sayfasını aç. Asistan yalnızca ziyaretçinin görebileceği bilgilerle cevap verir:

- **Herkes** yalnızca herkese açık bilgileri görür.
- **Giriş yapanlar** GitHub veya Google ile kim olduklarını gösterir ve onlarla paylaştıklarını da görür.
- **Davetliler** onlar için oluşturduğun bağlantıyı açar. Bağlantıyı istediğin an iptal edebilirsin.

Paneli yalnızca sen açabilirsin. Diğer herkes, giriş yapsa bile yalnızca asistanı kullanır. Giriş yapmak ziyaretçiye daha fazlasını gösterecekse asistan bunu önerir; istersen ilk sorudan önce girişi zorunlu tutabilirsin.

Ziyaretçi sade bir cevap ve varsa herkese açık bağlantıları görür. Neyin neye dayandığını yalnızca sen, paneldeki konuşmada numaralı notlarla görürsün. Dayanakları model seçer; modele verilmemiş bir bilgiyi gösterenleri kod siler. Ziyaretçilerin GitHub ile girebilmesi için GitHub uygulamasını oluştururken "Uygulamayı başka hesaplar da kullanabilsin" seçeneğini işaretle.

## Ne kadar iyi cevap veriyor

Bir konuşmayı açıp cevabın altındaki **Bu cevap nasıl oluştu** satırına bas: hangi modelin yazdığını, neye baktığını, ne kadar sürdüğünü ve kaç token harcadığını görürsün. Konuşulanlar orada tutulmaz.

Model değiştirmeden önce ona, gerçekte var olmayan iki kişi hakkında cevabı belli altmış soru sor:

```bash
docker compose run --rm -T --no-deps app node dist/server/eval/main.js > answers.md
```

Asistanın yanında, kendi konteynerinde çalışır ve yaklaşık 900 MB bellek ister. Senin modellerini kullanır; sağlayıcında en fazla üç milyon token harcar ve asistanın günlük sınırından düşmez. `--times 1` daha ucuz bir ilk bakış, `--group privacy` tek bir konu içindir. Tek bir cevap bile gizli bir şey söylerse sonuç geçmez ([ADR 0019](docs/adr/0019-questions-with-known-answers.md)).

## Dışarıya yalnızca asistan

Panel kendi portunda çalışabilir. O zaman dışarıya açık adreste ne giriş sayfası ne de yönetim bulunur:

```bash
ADMIN_URL=http://localhost:3001
```

3000 portunu yayınla, 3001'i kendine sakla. Uzaktaki sunucuya SSH tüneliyle bağlanabilirsin: `ssh -L 3001:localhost:3001 sunucun`. Docker Compose bu portu zaten yalnızca sunucunun kendisine açar. Ayarı GitHub App'i oluşturmadan önce yap ya da uygulamanın geri dönüş adreslerine `<ADMIN_URL>/api/auth/github/callback` adresini ekle.

## İnsanlar sana ulaşabilsin

Bir ziyaretçi seninle görüşmek ya da mesaj bırakmak istediğinde asistanın ad, e-posta adresi ve konu için kısa bir form açar; söyledikleri formda hazır gelir. İstek **Gelenler** bölümünde seni bekler, e-posta veya Telegram ile de haber verilir. Kabul edip saat seçersen ziyaretçiye takvim davetiyle birlikte e-posta gider. Sen onaylamadan hiçbir şey kesinleşmez.

## Yapay zekâ asistanları seni sorabilsin

**Paylaşım** bölümünden herkese açık erişimi aç, sonra isteyen bağlansın:

```bash
claude mcp add --transport http mostlyme https://alan.adin/mcp
```

Salt okunurdur, yalnızca herkese açık bilgileri gösterir ve model çalıştırmadığı için sana maliyeti olmaz. Her cevap, bilginin açık bir kaynağa mı, gizli bir kaynağa mı yoksa senin beyanına mı dayandığını söyler.

Kendi araçların için aynı sayfadan bir anahtar oluştur. Anahtarla onayladığın her şeyi, istekleri ve konuşmaları görürler, bir isteğe verdiğin yanıtı da kaydedebilirler:

```bash
claude mcp add --transport http mostlyme-owner https://alan.adin/mcp --header "Authorization: Bearer mme_…"
```

Anahtarı parola gibi sakla. İstediğin an kaldırabilirsin.

## Bugün neler çalışıyor

- **İstediğin model:** Anthropic, OpenAI, Gemini, OpenRouter, Ollama veya OpenAI uyumlu herhangi bir sunucu. Anahtarlar şifrelenir ve bir daha gösterilmez.
- **Sahiplik:** GitHub veya Google girişi, hesabının değişmeyen kimliğine bağlanır.
- **Repo izinleri:** Yalnızca seçtiğin repolara salt okunur erişim. Her repo için gizli, herkes, giriş yapanlar veya yalnızca davetliler seçilir.
- **Kanıtlı bilgi:** Belgelerinden ve repolarından çıkan, senin onayladığın bilgiler.
- **Bağlantılar ve Medium yazıları:** Seni başka nerede bulabilecekleri ve orada yazdıkların.
- **Kanıtlı sohbet:** Dayanakları gösteren cevaplar, basit sorular için küçük model, ana model hata verirse yedek model.
- **Uygulanan limitler:** Ziyaretçi başına mesaj, günlük token ve cevap başına model çağrısı.
- **Herkese açık MCP sunucusu:** Eski ve yeni tüm MCP istemcileri için sekiz salt okunur araç.
- **Okuyabildiğin konuşmalar:** Her konuşma, kısa bir özetle, kiminle olduğuyla ve seçtiğin saklama süresiyle (varsayılan 90 gün ya da süresiz) görünür. İstediğini silebilirsin.
- **Bildirimler:** Biri konuşma başlattığında e-posta (kendi SMTP sunucun, TLS zorunlu) ya da Telegram mesajı; hemen ya da günde bir özet olarak. Sen kurana kadar kapalıdır; ayrıntı için [karar kaydına](docs/adr/0005-notifications.md) bak (İngilizce).
- **Hareketler:** Kimin giriş yaptığı ve neyin değiştiği kaydedilir.
- **İngilizce ve Türkçe:** [Yeni dil eklemek](CONTRIBUTING.md#add-a-language) tek dosyalık iş.

## Yol haritası

- [x] **Temel:** kurulum sihirbazı, giriş, modeller, limitler, repo izinleri
- [x] **Bilgi:** CV, LinkedIn, GitHub ve Medium'dan senin onayladığın, kanıtlı bir bilgi grafiği ve herkese açık MCP sunucusu
- [x] **Sohbet:** kanıtlı cevaplar, kademeli erişim, davetler, uygulanan limitler
- [x] **Üretken arayüz:** cevaplar zaman çizelgesi, proje kartları, karşılaştırma, gruplanmış beceriler, iş ilanı eşleştirmesi ve takip sorusu düğmeleri taşıyabilir; her iddia kanıtıyla birlikte gelir ([ADR 0004](docs/adr/0004-generative-ui.md))
- [x] **Asistan:** panelde konuşma özetleri, e-posta ve Telegram bildirimleri
- [ ] **Ajanlar arası görüşme:** başkalarının ajanları seninkiyle konuşur, hassas sorular onayını bekler
- [ ] **Yayılma:** siteye gömülebilen sohbet, MostlyMe ile yapılan ajanların vitrini

Kararların gerekçeleri [karar kayıtlarında](docs/adr) (İngilizce).

## Projeye destek

MostlyMe işine yaradıysa vereceğin bir ⭐ başkalarının da projeyi bulmasına yardımcı olur. [Katkılara](CONTRIBUTING.md) ve çevirilere açığız.

[Nevzat Çırak](https://github.com/nevzatcirak) tarafından geliştiriliyor. Kurulum deneyiminde [AI Portfolio Builder](https://github.com/mutlumehmet/ai-portfolio-builder) projesinden esinlenildi. Lisans: [Apache-2.0](LICENSE).
