# Chia Dien

Web chia tien dien cho hai ho dung chung cong to tong. Khong can tai khoan EVN.
Node server phuc vu giao dien va lam proxy Google Sheets; khong can cai them thu vien.

## Chay

Can Node.js 22:

```sh
npm start
```

Mo http://localhost:3000. Chay kiem thu bang `npm test`.

## Ma truy cap 6 chu so

- Mo web se hien man hinh nhap ma; ma mac dinh theo yeu cau la `080990`.
- Doi ma tren server bang bien moi truong `APP_PIN` (chuoi dung 6 chu so, giu so 0 dau).
  Khong dua ma vao frontend. File `.env.example` chi la mau, server khong tu nap `.env`.
- Xac thuc o server, chan ca giao dien va API bao cao/doc/ghi/xoa/tai ma Google.
- Cookie HttpOnly, SameSite=Strict; them Secure khi `NODE_ENV=production`, can HTTPS.
- Phien toi da 12 gio, nam trong bo nho server. Restart/cold start se can nhap ma lai.
- Co nut Dang xuat; xoa session tren server, khong xoa bao cao hay ban nhap.
- Gioi han 5 lan sai trong 60 giay theo dia chi socket. Neu sau reverse proxy,
  hai nha co the chung gioi han; khong tin tuy tien X-Forwarded-For tu client.
- Dung cho hai nha chung ma, khong phan quyen tung nguoi. Ma 6 chu so la lop bao ve
  nhe, khong thay the mat khau manh hay tai khoan rieng cho du lieu nhay cam.
- Khi production, bat buoc cau hinh APP_PIN, dia chi HTTPS va secret Google.
  Local van chi bind localhost; Render production bind 0.0.0.0 theo PORT.

## Quy tac

- Phep tinh moi dung bieu gia dien sinh hoat 5 bac theo Quyet dinh 2892/QD-BCT, co hieu luc tu 01/11/2026.
- Hai nha dung chung mot dinh muc. Bon bac dau lan luot co 100, 100, 200 va 300 kWh. Phan vuot 700 kWh vao bac 5.
- Don gia tung bac lan luot la 1.901, 2.289, 2.894, 3.456 va 3.844 dong/kWh, chua VAT.
- Chia deu tung bac, chuyen phan chua dung het cho ho con lai.
- Dien chenh lech = cong to tong - tong hai ho. Tinh tien phan nay sau dien rieng, chia doi tien.
- VAT mac dinh 8%, co the doi theo hoa don. Trinh duyet ghi nho muc moi nhat da nhap; moi bao cao luu thue suat da dung khi tinh.
- Lam tron tong va phan A den dong; phan B la tong tru A de khop tong (chenh lech lam tron toi da 1 dong).
- Neu khong nhap cong to tong, chi tinh dien hai ho, chua tinh chenh lech.
- Ban nhap luu trong localStorage. Bao cao duoc gui len Google Sheets qua server khi bam Luu.
  Font Google la tai nguyen ngoai, co font du phong.
- Cong to tong va hai cong to phu phai do cung ky. Ket qua la du tinh, khong doi soat hoa don EVN thuc te.

Sua bieu gia tai `calculator.mjs`. Doi chieu dinh muc chung voi hop dong hoac hoa don.

Cap nhat ban trien khai Apps Script tu `google-apps-script/Code.gs` truoc khi trien khai web voi bieu gia moi. Ban Apps Script moi doc duoc bao cao 6 bac da luu va luu duoc bao cao 5 bac. Giu nguyen URL `/exec` va token, khong can chay lai `setup`.

## Luu bao cao Google Sheets

- Mo phan "Bao cao tien dien theo thang" tren web va lam theo thiet lap mot lan.
- ID Sheet nguoi dung cung cap duoc dat trong `reports.mjs`. Neu doi Sheet, cap nhat ID
  va duong dan trong `index.html`, sau do tai lai ma Apps Script va trien khai lai.
- Tai ma ket noi tu web. File nay co token bi mat rieng, duoc sinh tren server;
  khong commit, chia se, hoac dua vao JavaScript frontend.
- Dan ma vao Apps Script cua Sheet, chay `setup`, tu kiem tra va cap quyen Google.
- Deploy Web app: execute as yourself, access Anyone. Chi endpoint duoc truy cap
  Internet; Sheet van rieng tu. Moi lenh doc/ghi yeu cau token. Neu to chuc khong
  cho phep cach deploy nay thi can doi sang OAuth, khong bo qua canh bao bao mat.
- Dan URL /exec vao web. Server chi luu cau hinh sau khi Google xac nhan doc thanh cong.
- Apps Script tao tab `BaoCaoWeb` moi, khong sua tab mau da upload.
- Moi ky luu mot snapshot gom inputs, gia, VAT, ket qua, thoi gian va revision.
  Ghi de cung thang can xac nhan, khop revision va khoa dong thoi tren Apps Script.
- Mo bao cao cu de in dung snapshot da chot. Neu sua hoac luu lai, ap dung gia hien tai.
- Thieu cong to tong thi Sheet de trong cac o tong/chenh lech, khong gia dinh hao hut 0.
- Khong sua tung o cua `BaoCaoWeb` bang tay; JSON la ban luu day du de web doc lai.
  Khi can sua, mo tren web va luu lai. Tab mau `BaoCao` khong tu lien ket voi tab web.
- Khi timeout, thao tac co the da duoc Google ghi: tai lai lich su de doi chieu,
  khong tu dong gui lai va khong hien "da luu" khi chua nhan xac nhan.
- Cau hinh endpoint/token luu tai `.local/sheets.json`, quyen file 0600.
  Secret va source server khong duoc phuc vu qua HTTP, API chan cross-origin.
- Production su dung SHEETS_ENDPOINT + SHEETS_TOKEN tu bien moi truong, khong phu
  thuoc o dia hosting. Khong tu sinh token moi khi thieu cau hinh production.
- Host public chi duoc chap nhan neu khop RENDER_EXTERNAL_URL,
  RENDER_EXTERNAL_HOSTNAME hoac APP_ORIGIN. Origin API phai khop host tin cay.
- GET /healthz tra trang thai server, khong can dang nhap va khong goi Google.
- Endpoint tai ma Apps Script bi chan tren production, ke ca khi da dang nhap.
- Bao cao da nam tren Google khong phu thuoc localStorage. Tuy nhien mat file
  cau hinh/token tren server se can thiet lap lai ket noi; nen sao luu rieng an toan.

## Deploy Render Free

Repo co `render.yaml`, `package-lock.json`, health check va cau hinh Node 22.
Xem `DEPLOY_RENDER.md`. Chi dung plan free, khong can database hay persistent disk.

## Xoa bao cao da luu

- Moi dong lich su co nut Xoa, xac nhan ky thang va tong tien truoc khi gui.
- Xoa dong that tren `BaoCaoWeb`, khong chi an khoi giao dien. Khong co undo tren web.
  Neu chi sai so lieu, co the Mo / in, sua inputs roi luu de ghi de cung thang.
- Xoa yeu cau revision dung, token dung va khoa Apps Script. Neu nguoi khac da sua
  hoac xoa ky nay thi tra conflict, khong xoa ban moi. Khong ho tro xoa hang loat.
- Khi timeout hoac chua co xac nhan dung tu Google, giu nguyen lich su tren giao dien
  va bao tai lai de doi chieu. Khong tu dong gui lai yeu cau xoa.
- Ban nhap tren may duoc giu, nhung khong con duoc danh dau la bao cao da luu.
- Ban Apps Script cu chua ho tro delete: web hien huong dan cap nhat va khoa nut Xoa.
  Tai lai ma ket noi tu web, thay ma Apps Script va cap nhat ban trien khai:
  Manage deployments -> Edit -> New version -> Deploy. Giu nguyen URL va token;
  khong can chay lai setup. Bam Tai lai lich su sau khi trien khai thanh cong.

## Nhap chi so cong to

- Moi nha co the chon nhap truc tiep kWh, hoac chi so thang truoc/thang nay.
- Che do chi so tu dong tinh hieu, giu o kWh readonly. Chap nhan toi da 2 chu so
  thap phan; bang nhau la 0 kWh. Thieu mot chi so thi chua tinh, khong coi la 0.
- Chi so moi nho hon cu se bao loi; neu thay/quay vong cong to thi dung nhap kWh
  da doi soat, khong tu suy doan so dien.
- Server tu tinh lai tu chi so, khong tin kWh duoc gui len tu trinh duyet.
- Luu mode va ca hai chi so trong inputs cua snapshot JSON; mo bao cao se khoi phuc
  chinh xac. Bao cao cu khong co mode thi mac dinh nhap truc tiep.
- Khong doi cau truc cot BaoCaoWeb, khong can cap nhat Apps Script cho tinh nang nay.
