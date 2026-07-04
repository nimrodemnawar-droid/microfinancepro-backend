// seeds/run.js — Seed database with demo data
const bcrypt = require('bcryptjs');
const { pool, testConnection } = require('../src/config/database');
require('dotenv').config();

const seed = async () => {
  const ok = await testConnection();
  if (!ok) { console.error('DB connection failed'); process.exit(1); }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    console.log('Seeding database...\n');

    // ── BRANCHES ──
    console.log('  → Seeding branches...');
    await client.query(`
      INSERT INTO branches (id, name, town, county, phone, email, is_active) VALUES
        ('b0000001-0000-0000-0000-000000000001','Nairobi HQ','Nairobi','Nairobi','0700-000-001','nairobi@mfp.ke',true),
        ('b0000001-0000-0000-0000-000000000002','Mombasa Branch','Mombasa','Mombasa','0700-000-002','mombasa@mfp.ke',true),
        ('b0000001-0000-0000-0000-000000000003','Kisumu Branch','Kisumu','Kisumu','0700-000-003','kisumu@mfp.ke',true),
        ('b0000001-0000-0000-0000-000000000004','Nakuru Branch','Nakuru','Nakuru','0700-000-004','nakuru@mfp.ke',true),
        ('b0000001-0000-0000-0000-000000000005','Eldoret Branch','Eldoret','Uasin Gishu','0700-000-005','eldoret@mfp.ke',true)
      ON CONFLICT (name) DO NOTHING`);

    // ── STAFF (9 roles) ──
    console.log('  → Seeding staff...');
    const hash = await bcrypt.hash('Admin@2026', 12);
    const staffData = [
      ['a0000001-0000-0000-0000-000000000001','ST-0001','James Mutua','james.mutua@mfp.ke','0711-000-001','super_admin','b0000001-0000-0000-0000-000000000001'],
      ['a0000001-0000-0000-0000-000000000002','ST-0002','Sarah Njeri','sarah.njeri@mfp.ke','0711-000-002','ceo','b0000001-0000-0000-0000-000000000001'],
      ['a0000001-0000-0000-0000-000000000003','ST-0003','C. Waweru','c.waweru@mfp.ke','0711-000-003','branch_manager','b0000001-0000-0000-0000-000000000002'],
      ['a0000001-0000-0000-0000-000000000004','ST-0004','B. Maina','b.maina@mfp.ke','0711-000-004','loan_officer','b0000001-0000-0000-0000-000000000001'],
      ['a0000001-0000-0000-0000-000000000005','ST-0005','F. Njoroge','f.njoroge@mfp.ke','0711-000-005','accountant','b0000001-0000-0000-0000-000000000001'],
      ['a0000001-0000-0000-0000-000000000006','ST-0006','E. Mwangi','e.mwangi@mfp.ke','0711-000-006','recovery_officer','b0000001-0000-0000-0000-000000000004'],
      ['a0000001-0000-0000-0000-000000000007','ST-0007','P. Achieng','p.achieng@mfp.ke','0711-000-007','auditor','b0000001-0000-0000-0000-000000000001'],
      ['a0000001-0000-0000-0000-000000000008','ST-0008','M. Kamau','m.kamau@mfp.ke','0711-000-008','cashier','b0000001-0000-0000-0000-000000000001'],
      ['a0000001-0000-0000-0000-000000000009','ST-0009','R. Otieno','r.otieno@mfp.ke','0711-000-009','customer_support','b0000001-0000-0000-0000-000000000001'],
      ['a0000001-0000-0000-0000-000000000010','ST-0010','A. Ochieng','a.ochieng@mfp.ke','0711-000-010','loan_officer','b0000001-0000-0000-0000-000000000003'],
    ];
    for (const s of staffData) {
      await client.query(`
        INSERT INTO staff (id,staff_code,full_name,email,phone,role,branch_id,password_hash,must_change_password,is_active)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,false,true) ON CONFLICT (email) DO NOTHING`,
        [...s, hash]);
    }

    // Update branch managers
    await client.query(`UPDATE branches SET manager_id='a0000001-0000-0000-0000-000000000004' WHERE id='b0000001-0000-0000-0000-000000000001'`);
    await client.query(`UPDATE branches SET manager_id='a0000001-0000-0000-0000-000000000003' WHERE id='b0000001-0000-0000-0000-000000000002'`);

    // ── LOAN PRODUCTS ──
    console.log('  → Seeding loan products...');
    await client.query(`
      INSERT INTO loan_products (name,code,description,min_amount,max_amount,min_term_months,max_term_months,interest_rate,interest_type,processing_fee_pct,requires_guarantor,is_active)
      VALUES
        ('Personal Loan','PL-001','General purpose personal loan',5000,500000,3,36,20.0,'reducing',1.5,false,true),
        ('Business Loan','BL-001','Business development and working capital',10000,2000000,6,60,18.0,'reducing',1.5,true,true),
        ('Agricultural Loan','AG-001','Farming inputs, equipment and development',5000,1000000,6,24,15.0,'reducing',1.0,true,true),
        ('Emergency Loan','EM-001','Quick disbursement emergency loan',1000,100000,1,12,24.0,'flat',2.0,false,true),
        ('Group Loan','GL-001','Joint liability group loan',5000,5000000,6,36,16.0,'reducing',1.0,false,true),
        ('Asset Finance','AF-001','Vehicle, equipment and asset financing',50000,5000000,12,60,17.0,'reducing',2.0,true,true),
        ('Salary Advance','SA-001','Advance on next salary for employed staff',5000,200000,1,6,15.0,'flat',1.0,false,true)
      ON CONFLICT (code) DO NOTHING`);

    // ── SAVINGS PRODUCTS ──
    console.log('  → Seeding savings products...');
    await client.query(`
      INSERT INTO savings_products (name,code,description,interest_rate,min_balance,min_deposit,is_fixed_deposit,is_active)
      VALUES
        ('Individual Savings','IS-001','Regular individual savings account',5.0,0,500,false,true),
        ('Fixed Deposit','FD-001','Fixed term deposit with higher interest',11.0,10000,10000,true,true),
        ('Group Savings','GS-001','Savings for chama/group members',6.0,0,200,false,true),
        ('Target Savings','TS-001','Goal-based savings plan',5.0,0,500,false,true),
        ('Childrens Account','CH-001','Education savings for children',7.0,0,200,false,true)
      ON CONFLICT (code) DO NOTHING`);

    // ── CHART OF ACCOUNTS ──
    console.log('  → Seeding chart of accounts...');
    await client.query(`
      INSERT INTO chart_of_accounts (account_code,account_name,account_type,description) VALUES
        ('1000','Current Assets','asset','Short-term assets'),
        ('1100','Cash & Bank','asset','Physical cash and bank accounts'),
        ('1200','Loan Portfolio (Gross)','asset','Total outstanding loan balances'),
        ('1300','Interest Receivable','asset','Accrued but uncollected interest'),
        ('2000','Liabilities','liability','Total liabilities'),
        ('2100','Customer Savings','liability','Deposits held for customers'),
        ('2200','Borrowings','liability','External funding'),
        ('3000','Equity','equity','Member equity and retained earnings'),
        ('3100','Share Capital','equity','Paid-up share capital'),
        ('3200','Retained Earnings','equity','Accumulated profits'),
        ('4000','Income','income','Revenue accounts'),
        ('4100','Interest Income','income','Interest earned on loans'),
        ('4200','Processing Fees','income','Loan application fees'),
        ('4300','Penalty Income','income','Late payment penalties'),
        ('5000','Expenses','expense','Operational expenses'),
        ('5100','Staff Salaries','expense','Employee compensation'),
        ('5200','Loan Loss Provisions','expense','Provision for bad debts'),
        ('5300','Operating Expenses','expense','General running costs'),
        ('5400','Interest Expense','expense','Interest paid on borrowings')
      ON CONFLICT (account_code) DO NOTHING`);

    // ── DEMO CUSTOMERS ──
    console.log('  → Seeding demo customers...');
    const customers = [
      ['C-28814','Grace Otieno','28441891',null,'Nairobi','Nairobi','0712-345-678','grace.otieno@email.com','Retailer',null,null,'verified','borrower','b0000001-0000-0000-0000-000000000001',782],
      ['C-29031','David Kamau','29031002',null,'Kisumu','Kisumu','0723-456-789','david.kamau@email.com','Trader',null,null,'verified','both','b0000001-0000-0000-0000-000000000003',641],
      ['C-27590','Amina Hassan','27590331',null,'Nakuru','Nakuru','0734-567-890','amina.hassan@email.com','Farmer',null,null,'verified','borrower','b0000001-0000-0000-0000-000000000004',719],
      ['C-29102','Peter Mwangi','29102445',null,'Mombasa','Mombasa','0745-678-901','peter.mwangi@email.com','Driver',null,null,'pending','borrower','b0000001-0000-0000-0000-000000000002',490],
      ['C-28967','Wanjiru Njoroge','28967556',null,'Nairobi','Nairobi','0756-789-012','wanjiru.njoroge@email.com','Business Owner',null,null,'verified','both','b0000001-0000-0000-0000-000000000001',760],
      ['C-30021','Lydia Chebet','30021667',null,'Eldoret','Uasin Gishu','0767-890-123','lydia.chebet@email.com','Teacher',null,null,'verified','savings','b0000001-0000-0000-0000-000000000005',730],
      ['C-28102','Hassan Osman','28102778',null,'Nakuru','Nakuru','0778-901-234','hassan.osman@email.com','Livestock Farmer',null,null,'verified','borrower','b0000001-0000-0000-0000-000000000004',688],
      ['C-29450','Faith Wambui','29450112',null,'Nairobi','Nairobi','0789-012-345','faith.wambui@email.com','Nurse',null,null,'verified','both','b0000001-0000-0000-0000-000000000001',754],
    ];
    for (const c of customers) {
      await client.query(`
        INSERT INTO customers
          (customer_code,full_name,national_id,passport_no,county,town,phone,email,
           occupation,employer,kra_pin,kyc_status,segment,branch_id,credit_score,
           registered_by,is_active)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,true)
        ON CONFLICT (customer_code) DO NOTHING`,
        [...c, 'a0000001-0000-0000-0000-000000000004']);
    }

    // ── DEMO NOTIFICATIONS ──
    console.log('  → Seeding notifications...');
    await client.query(`
      INSERT INTO notifications (staff_id, type, title, body, action_url, is_read) VALUES
        ('a0000001-0000-0000-0000-000000000001','danger','3 loans exceeded 90-day threshold','Nakuru branch — immediate action required.','/collections',false),
        ('a0000001-0000-0000-0000-000000000001','danger','AML flag raised on account C-27031','Unusual transaction pattern detected.','/compliance',false),
        ('a0000001-0000-0000-0000-000000000001','ok','M-Pesa reconciliation completed','1,284 transactions matched successfully.','/mobilemoney',false),
        ('a0000001-0000-0000-0000-000000000001','warn','CBK quarterly return due in 32 days','Submit by 1 Jul 2026 to avoid penalties.','/compliance',true),
        ('a0000001-0000-0000-0000-000000000001','info','New customer registered','Peter Odhiambo — KYC pending verification.','/customers',true)
      ON CONFLICT DO NOTHING`);

    await client.query('COMMIT');
    console.log('\n✓ Database seeded successfully!');
    console.log('\nDefault login credentials (password: Admin@2026):');
    console.log('  super_admin      → james.mutua@mfp.ke');
    console.log('  ceo              → sarah.njeri@mfp.ke');
    console.log('  branch_manager   → c.waweru@mfp.ke');
    console.log('  loan_officer     → b.maina@mfp.ke');
    console.log('  accountant       → f.njoroge@mfp.ke');
    console.log('  recovery_officer → e.mwangi@mfp.ke');
    console.log('  auditor          → p.achieng@mfp.ke');
    console.log('  cashier          → m.kamau@mfp.ke');
    console.log('  customer_support → r.otieno@mfp.ke\n');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Seeding failed:', err.message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
};

seed();
