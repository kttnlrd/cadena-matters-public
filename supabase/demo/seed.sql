-- Demo data: a made-up firm, people, clients and matters, with time, disbursements, trust money and invoices dated
-- around today so every screen has something to show. Every name is fictional. Run after demo_mode.sql.
do $$
declare
  adm uuid; fe uuid; sup uuid; acc uuid;
  c1 uuid; c2 uuid; c3 uuid;
  m1 uuid; m2 uuid; m3 uuid; m4 uuid;
  acct uuid; inv invoices;
  mon date := date_trunc('week', current_date)::date;   -- this Monday
  ids uuid[];
begin
  insert into staff (email, display_name, initials, role, default_rate, billing_target_annual) values
    ('admin@demo.example', 'Alex Demo', 'AD', 'admin', 550, 600000) returning id into adm;
  insert into staff (email, display_name, initials, role, default_rate, billing_target_annual) values
    ('lawyer@demo.example', 'Sam Example', 'SE', 'fee_earner', 420, 450000) returning id into fe;
  insert into staff (email, display_name, initials, role, default_rate) values
    ('support@demo.example', 'Jo Sample', 'JS', 'support', 180) returning id into sup;
  insert into staff (email, display_name, initials, role, default_rate) values
    ('accounts@demo.example', 'Pat Ledger', 'PL', 'accounts', 0) returning id into acc;

  update firm_settings set legal_name = 'Demo Law Pty Ltd', trading_name = 'Demo Law', abn = '00 000 000 000',
    address = '1 Example Street, Brisbane QLD 4000', phone = '07 0000 0000', email = 'accounts@demo.example',
    bank_account_name = 'Demo Law Office Account', bank_bsb = '000-000', bank_account_number = '00000000',
    payment_terms = 'Payment within 14 days.', invoice_footer = 'Demo data only.' where id;

  insert into clients (name, kind, email) values ('Northwind Holdings Pty Ltd', 'company', 'office@northwind.example') returning id into c1;
  insert into clients (name, kind, email) values ('Riverbend Family Trust', 'trust', 'trustee@riverbend.example') returning id into c2;
  insert into clients (name, kind, email) values ('Morgan Example', 'person', 'morgan@example.example') returning id into c3;

  insert into matters (client_id, title, area, responsible_id, estimate_amount, opened_on)
    values (c1, 'Group restructure advice', 'T', adm, 20000, mon - 60) returning id into m1;
  insert into matters (client_id, title, area, responsible_id, estimate_amount, opened_on)
    values (c2, 'Division 7A loan review', 'T', fe, 6000, mon - 30) returning id into m2;
  insert into matters (client_id, title, area, responsible_id, billing_basis, fee_amount, opened_on)
    values (c3, 'Share sale agreement', 'C', adm, 'fixed', 3500, mon - 14) returning id into m3;
  insert into matters (client_id, title, area, responsible_id, opened_on)
    values (c1, 'General corporate', 'C', fe, mon - 90) returning id into m4;

  -- Time: the last fortnight posted, this week a mix of posted and draft.
  insert into time_entries (matter_id, staff_id, work_date, minutes, narration, work_type) values
    (m1, adm, mon - 14, 120, 'Initial meeting with directors on the restructure', 'MEETING'),
    (m1, fe,  mon - 13, 180, 'Research on rollover relief and consolidation', 'RESEARCH'),
    (m1, adm, mon - 12, 90,  'Review structure chart and shareholdings', 'ADVICE'),
    (m2, fe,  mon - 11, 150, 'Review loan accounts and minimum yearly repayments', 'RESEARCH'),
    (m1, adm, mon - 7,  60,  'Call with accountant on the steps plan', 'MEETING'),
    (m1, fe,  mon - 6,  240, 'Draft advice on restructure options', 'DRAFTING'),
    (m2, fe,  mon - 5,  120, 'Draft loan agreement', 'DRAFTING'),
    (m3, adm, mon - 5,  90,  'Review share sale agreement', 'DRAFTING'),
    (m4, sup, mon - 4,  30,  'Update company register', 'CORRESP'),
    (m1, adm, mon,      90,  'Settle restructure advice', 'ADVICE'),
    (m2, fe,  mon,      60,  'Email client on repayment schedule', 'CORRESP'),
    (m3, fe,  mon + 1,  120, 'Mark up purchaser comments', 'DRAFTING'),
    (m1, fe,  mon + 1,  90,  'Prepare ATO private ruling outline', 'ATO');
  update time_entries set status = 'posted' where work_date < mon or (work_date = mon and staff_id = adm);
  -- Two drafts for today, so the timesheet has unposted work.
  insert into time_entries (matter_id, staff_id, work_date, minutes, narration, work_type) values
    (m2, adm, current_date, 30, 'Review draft loan agreement', 'ADVICE'),
    (m4, adm, current_date, 18, 'Board minutes', 'DRAFTING');

  insert into disbursements (matter_id, incurred_on, description, amount_ex_gst, gst, kind, status, created_by) values
    (m1, mon - 10, 'ASIC company search', 18, 0, 'hard', 'posted', adm),
    (m1, mon - 6,  'Courier', 25, 2.5, 'hard', 'posted', sup),
    (m2, mon - 5,  'Photocopying', 12, 1.2, 'soft', 'posted', fe);

  -- Trust: money in for two matters, part applied to an invoice below.
  insert into trust_accounts (name, bank, bsb, account_number)
    values ('Demo Law Trust Account', 'Example Bank', '000-000', '11111111') returning id into acct;
  perform post_trust_transaction(acct, 'receipt', mon - 20, 'eft', 'Northwind Holdings Pty Ltd', 'Money on account',
    jsonb_build_array(jsonb_build_object('matter_id', m1, 'amount', 5000)), 'DEMO-1');
  perform post_trust_transaction(acct, 'receipt', mon - 10, 'eft', 'Riverbend Family Trust', 'Money on account',
    jsonb_build_array(jsonb_build_object('matter_id', m2, 'amount', 1500)), 'DEMO-2');

  -- Invoices: one posted and partly paid from trust, one draft waiting to be posted.
  select array_agg(id) into ids from time_entries where matter_id = m1 and work_date < mon - 7;
  inv := create_draft_invoice(m1, null, null, ids, array[]::uuid[]);
  inv := post_invoice(inv.id, mon - 8);
  perform pay_invoice_from_trust(inv.id, acct, mon - 7, 2000);
  inv := create_draft_invoice(m2);
end $$;
