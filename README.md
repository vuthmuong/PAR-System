# ប្រព័ន្ធគ្រប់គ្រង និងតាមដានបំណុល PAR (Loan PAR Management System with TiDB)

ប្រព័ន្ធនេះត្រូវបាន Design ឡើងដើម្បីជំនួស និងពង្រឹងប្រសិទ្ធភាពពី **Google Apps Script & Google Sheets** មកជា **Modern Web Application** ដែលប្រើប្រាស់ **TiDB (Distributed SQL Database)** ជា Database ស្នូល ជាមួយ Interface ទំនើប ងាយស្រួលប្រើប្រាស់ និងគាំទ្រអក្សរខ្មែរយ៉ាងពេញលេញ។

---

## 📁 រចនាសម្ព័ន្ធគម្រោង (Project Architecture)

```
d:\Code PAR\
├── database/
│   ├── schema.sql          # DDL Script បង្កើត Tables, Indexes និង Views លើ TiDB
│   └── seed.sql            # ទិន្នន័យគំរូសម្រាប់តេស្ត (Sample Data)
├── public/                 # User Interface (Frontend Web)
│   ├── css/style.css       # ស្ទាយ Interface + គាំទ្រពុម្ពអក្សរខ្មែរ (Kantumruy Pro, Battambang)
│   ├── js/app.js           # Frontend Logic ភ្ជាប់ជាមួយ TiDB REST API
│   └── index.html          # ផ្ទាំង Interface សម្រាប់អ្នកប្រើប្រាស់
├── src/                    # Backend API (Node.js & Express)
│   ├── config/db.js        # ដំណរភ្ជាប់ TiDB Pool + SSL Support + Fallback Demo
│   ├── routes/api.js       # REST APIs (Collection, Reports, Solutions, etc.)
│   └── server.js           # Server ចម្បង
├── .env                    # ការកំណត់ Database Credentials
├── .env.example            # គំរូ Environment Variables
└── package.json            # Dependencies
```

---

## 🗄️ រចនាសម្ព័ន្ធ TiDB Database Schema

រចនាសម្ព័ន្ធត្រូវបានបង្កើតឡើងតាមទម្រង់ទិន្នន័យពី `Collection`, `Ref` និង `PAR` Sheets ក្នុងកូដដើម៖

### ១. តារាង `credit_officers` (មន្ត្រីឥណទាន - មកពី Ref Sheet)
- `id` (INT AUTO_INCREMENT PRIMARY KEY)
- `name` (VARCHAR(150)) - ឈ្មោះមន្ត្រីឥណទាន (Khmer)
- `phone` (VARCHAR(50)) - លេខទូរស័ព្ទ
- `status` (ENUM('active', 'inactive'))

### ២. តារាង `loans` (បញ្ជីកម្ចីយឺតយ៉ាវ - មកពី Collection Sheet)
- `id` (BIGINT AUTO_INCREMENT PRIMARY KEY)
- `loan_code` (VARCHAR(50) UNIQUE) - លេខកូដកម្ចី
- `village` (VARCHAR(150)) - ភូមិ
- `customer_name` (VARCHAR(255)) - ឈ្មោះអតិថិជន និងអ្នករួមខ្ចី
- `product_type` (VARCHAR(100)) - ប្រភេទផលិតផល
- `principal_amount` (DECIMAL(15,2)) - ប្រាក់ដើមអនុម័ត
- `days_late` (INT) - ថ្ងៃជំពាក់ (Days Late)
- `due_date` (DATE) - ថ្ងៃត្រូវបង់ (Due Date)
- `times_late` (VARCHAR(50)) - ដង/ថ្ងៃយឺត
- `payoff_amount` (DECIMAL(15,2)) - ប្រាក់ត្រូវបង់ផ្តាច់
- `is_reported` (TINYINT(1)) - ស្ថានភាពរាយការណ៍ (0 = មិនទាន់, 1 = រាយការណ៍រួច)

### ៣. តារាង `par_records` (ដំណោះស្រាយ និងកំណត់ត្រា - មកពី PAR Sheet)
- `id` (BIGINT AUTO_INCREMENT PRIMARY KEY)
- `loan_code` (VARCHAR(50)) - លេខកូដកម្ចី
- `customer_name` (VARCHAR(255)) - ឈ្មោះអតិថិជន
- `credit_officer` (VARCHAR(150)) - ឈ្មោះមន្ត្រីឥណទាន
- `meeting_date` (DATE) - កាលបរិច្ឆេទចុះជួប
- `payment_date` (DATE) - កាលបរិច្ឆេទណាត់បង់
- `solution` (TEXT) - ដំណោះស្រាយ
- `report_date` (DATE) - កាលបរិច្ឆេទរាយការណ៍
- `status` (ENUM('Open', 'Closed')) - ស្ថានភាព

### ៤. View `v_par_reports`
- ធ្វើការ `LEFT JOIN` រវាង `par_records` និង `loans` ដោយស្វ័យប្រវត្ត ដើម្បីទាញយក **ប្រាក់ត្រូវបង់ផ្តាច់ (Payoff Amount)** មកបង្ហាញក្នុងរបាយការណ៍ដូចក្នុង Apps Script។

---

## 🚀 របៀបរៀបចំ និងភ្ជាប់ជាមួយ TiDB Cloud

### ជំហានទី ១៖ បង្កើត TiDB Database (ឥតគិតថ្លៃ)
1. ចូលទៅកាន់ [https://tidbcloud.com](https://tidbcloud.com) ហើយចុះឈ្មោះ (Sign Up) ដោយឥតគិតថ្លៃ។
2. បង្កើត **TiDB Serverless Cluster** (Free 5GB/ខែ ជារៀងរហូត)។
3. ចូលទៅកាន់ **SQL Editor** ក្នុងផ្ទាំង TiDB Cloud Dashboard។
4. បើកឯកសារ `database/schema.sql` រួច Copy កូដ SQL ទៅ Run ដើម្បីបង្កើត Tables។
5. (ជម្រើសបន្ថែម) បើកឯកសារ `database/seed.sql` រួច Copy ទៅ Run ដើម្បីបញ្ចូលទិន្នន័យគំរូ។

### ជំហានទី ២៖ កំណត់ Connection ក្នុង `.env`
ចម្លងព័ត៌មាន Host, User, Password ពី TiDB Cloud មកដាក់ក្នុង `.env`:

```env
DB_HOST=gateway01.ap-southeast-1.prod.aws.tidbcloud.com
DB_PORT=4000
DB_USER=your_username.root
DB_PASSWORD=your_password_here
DB_NAME=loan_par_db
DB_SSL=true
PORT=3000
```

> **ចំណាំ៖** ប្រសិនបើអ្នកមិនទាន់បានភ្ជាប់ TiDB Cloud ភ្លាមៗទេ ប្រព័ន្ធនឹងដំណើរការក្នុង **Demo Mode (In-Memory)** ដោយស្វ័យប្រវត្តិ ដើម្បីអោយលោកអ្នកអាចធ្វើតេស្ត Interface និងមុខងារទាំងអស់បានភ្លាមៗ!

---

## 💻 របៀប Build និងដំណើរការប្រព័ន្ធ (Build & Run System)

ប្រព័ន្ធនេះត្រូវបានបំពាក់នូវ **Build System** ពេញលេញសម្រាប់ទាំង Windows, Linux និង Docker៖

### ១. ដំណើរការ Build & Verify System
```powershell
# ត្រួតពិនិត្យ និង Build ប្រព័ន្ធ
npm run build
```
*(ឬចុច double-click លើ `build.bat` សម្រាប់ Windows)*

### ២. បង្កើត Tables លើ TiDB ដោយស្វ័យប្រវត្តិ (Automated Migration)
បន្ទាប់ពីបំពេញព័ត៌មាន TiDB ក្នុង `.env` រួច លោកអ្នកគ្រាន់តែដំណើរការ៖
```powershell
# បង្កើត Database, Tables, Views និង Indexes លើ TiDB
npm run db:init

# (ជម្រើសបន្ថែម) បញ្ចូលទិន្នន័យគំរូជាភាសាខ្មែរ
npm run db:seed
```

### ៣. បើកដំណើរការ Server
```powershell
# សម្រាប់ Production
npm start

# សម្រាប់ Development (Hot-reload / Watch)
npm run dev
```
*(ឬចុច double-click លើ `start.bat` លើ Windows)*

### ៤. Build ជាមួយ Docker (Containerization)
```bash
# Build និងដំណើរការ Container តាមរយៈ Docker Compose
docker-compose up -d --build
```

---

## ✨ លក្ខណៈពិសេសនៃ Interface

1. **ផ្ទាំង Dashboard សង្ខេប (Live Metrics):**
   - បង្ហាញចំនួនកម្ចីរង់ចាំដោះស្រាយ (Pending), ទំហំទឹកប្រាក់បង់ផ្តាច់សរុប (Payoff Amount), ចំនួនករណី Open PAR និងស្ថានភាពភ្ជាប់ TiDB (Online / Demo)។

2. **ផ្ទាំងទី ១៖ បញ្ចូលមូលហេតុ (Collection Tab):**
   - ច្រោះតាមភូមិ (Filter by Village) ដូចក្នុងកូដ Apps Script ចាស់។
   - ប្រអប់ស្វែងរកភ្លាមៗ (Instant Search) តាមលេខកូដកម្ចី ឬឈ្មោះអតិថិជន។
   - Freeze ជួរឈរឈ្មោះអតិថិជន និង Header ងាយស្រួលមើលលើទូរស័ព្ទ និងកុំព្យូទ័រ។
   - ប៊ូតុង "បញ្ចូល (Input)" បើក Popup Modal សម្រាប់កត់ត្រាការចុះជួប ថ្ងៃណាត់បង់ និងដំណោះស្រាយ។
   - ប្រព័ន្ធប្រើប្រាស់ **Database Transaction (ACID)** ដោយកែប្រែកំណត់ត្រាចាស់ទៅជា `Closed` និងបញ្ចូលកំណត់ត្រាថ្មីជា `Open` ព្រមទាំង update ស្ថានភាពក្នុងតារាងកម្ចីដោយស្វ័យប្រវត្តិ។

3. **ផ្ទាំងទី ២៖ ទាញរបាយការណ៍ (PAR Report Tab):**
   - ច្រោះតាមកាលបរិច្ឆេទរាយការណ៍ និងមន្ត្រីឥណទាន (Filter by Date & CO)។
   - គណនា និងបង្ហាញប្រាក់ត្រូវបង់ផ្តាច់ (Payoff Amount) ត្រឹមត្រូវ។
   - ប៊ូតុងទាញយក **CSV / Excel** ដែលបានបង្កប់ **UTF-8 BOM** ធានាថាមិនបាត់បង់អក្សរខ្មែរឡើយ។
   - ប៊ូតុង **បោះពុម្ព (Print)**។

4. **ផ្ទាំងទី ៣៖ បញ្ចូលកម្ចីថ្មី (Add Loan Tab):**
   - អាចបញ្ចូលកម្ចីយឺតយ៉ាវថ្មីទៅក្នុង Database ផ្ទាល់ដោយមិនចាំបាច់សរសេរ SQL។

5. **ផ្ទាំងទី ៤៖ នាំចូល & សម្អាតទិន្នន័យ (Import & Clean Data Tab):**
   - **នាំចូលកម្ចី PAR ពី Excel:** គាំទ្រឯកសារ `.xlsx`, `.xls`, `.csv` ដោយស្គាល់ឈ្មោះជួរឈរជាភាសាខ្មែរ (លេខកូដកម្ចី, ឈ្មោះអតិថិជន, ភូមិ, ប្រាក់ដើម, ថ្ងៃជំពាក់, ថ្ងៃត្រូវបង់, ប្រាក់បង់ផ្តាច់...) ព្រមទាំងមានប៊ូតុង **"ទាញយកគំរូ Excel"** ស្រាប់។
   - **នាំចូលបុគ្គលិកពី Excel (Staff Import):** គាំទ្រទម្រង់ **Staff Name, Position, Branch name, Group chat ID** សម្រាប់ភ្ជាប់ជាមួយ Group Telegram/Chat តាមសាខា ព្រមទាំងមានប៊ូតុង **"ទាញយកគំរូ Staff"** ស្រាប់។
   - **ដំណើរការ Background Auto-Clear ថ្ងៃបន្ទាប់:** ជួយ Clear សម្គាល់ `Remark = 1` ត្រឡប់មកជា `0` វិញដោយស្វ័យប្រវត្តិនាថ្ងៃបន្ទាប់ ដើម្បីត្រៀមប្រមូលបំណុលជាបន្ត។
   - **សម្អាតទិន្នន័យ (Danger Zone):**
     - *Reset Queue:* កំណត់កម្ចីទាំងអស់ត្រឡប់មកកាន់បញ្ជីតាមដានវិញ
     - *Clear PAR History:* សម្អាតប្រវត្តិដំណោះស្រាយ
     - *Clear All Loans:* សម្អាតកម្ចីទាំងអស់
     - *Full System Reset:* សម្អាតប្រព័ន្ធទាំងមូល
     - មានប្រព័ន្ធសុវត្ថិភាពបញ្ជាក់ពាក្យសម្ងាត់ **CONFIRM** មុននឹងអនុញ្ញាតអោយលុប។
