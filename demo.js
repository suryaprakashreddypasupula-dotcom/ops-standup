/* Synthetic sample data for ?demo=1. Every PO, company and workbench id below is
 * made up. This file exists so the layout can be reviewed without Google sign-in.
 * It mimics the tabs the real Sheet has and the Sheets API calls
 * app.js makes (metadata, values:batchGet, values:append / batchUpdate).
 */
(function () {
  "use strict";
  const P = "9_29";
  const TABS = {
    [`${P} Ops Summary`]: [
      ["timeframe", "factory", "category", "metric", "value"],
      ["Last 2d", "SOLEFORGE", "OTD", "Design Compliance %", 96.1],
      ["Last 2d", "SOLEFORGE", "OTD", "Printing Compliance %", 84.4],
      ["Last 2d", "SOLEFORGE", "OTD", "Production Compliance %", 87.3],
      ["Last 2d", "SOLEFORGE", "OTD", "Overall TAT P95 (BD)", 6],
      ["Last 2d", "SOLEFORGE", "Quality", "Overall Reject Rate", 12.89],
      ["Last 2d", "SOLEFORGE", "Quality", "Printing Scrap %", 8.93],
      ["Last 2d", "SOLEFORGE", "Volume", "Orders Placed", 212],
      ["Last 2d", "SOLEMATE", "OTD", "Design Compliance %", 97.4],
      ["Last 2d", "SOLEMATE", "OTD", "Printing Compliance %", 71.2],
      ["Last 2d", "SOLEFORGE", "OTD", "Overall TAT P99 (BD)", 5],
      ["Last 2d", "SOLEMATE", "OTD", "Overall TAT P99 (BD)", 10],
      ["Last 2d", "SOLEFORGE", "Quality", "Customer Reject (Remake) %", 2.4],
      ["Last 2d", "SOLEMATE", "Quality", "Customer Reject (Remake) %", 0.4],
      ["Last 2d", "SOLEMATE", "OTD", "OTS 1d Late", 67],
      ["Last 2d", "SOLEMATE", "OTD", "OTS 2d+ Late", 53],
      ["Last 2d", "SOLEMATE", "Quality", "Overall Reject Rate", 9.11],
      ["Last 2d", "SOLEMATE", "Volume", "Orders Placed", 388],
      ["Last 7d", "SOLEFORGE", "OTD", "Printing Compliance %", 88.0],
      ["Last 7d", "SOLEMATE", "OTD", "OTS 1d Late", 1],
      ["Last 7d", "SOLEMATE", "OTD", "Printing Compliance %", 74.9],
      ["Last 7d", "SOLEMATE", "Quality", "Scrap %", 5.34],
      ["Last 2bd", "ALL", "Customer Support", "Pylon BH TTFR P90 — Inbound (min)", 12],
      ["Last 2bd", "ALL", "Customer Support", "Pylon BH TTFR P99 — Inbound (min)", 1.4],
      ["Yesterday (9_28)", "ALL", "Customer Support", "Pylon BH TTFR P99 — Inbound (min)", 3.2],
      ["Yesterday (9_28)", "ALL", "Customer Support", "Pylon Ticket Volume — Inbound", 4],
      ["Yesterday (9_28)", "ALL", "Customer Support", "Pylon Ticket Volume — Inbound — Clinical", 1],
      ["Yesterday (9_28)", "ALL", "Customer Support", "Pylon Ticket Volume — Inbound — Intelligence", 0],
      ["Yesterday (9_28)", "ALL", "Customer Support", "Pylon Ticket Volume — Inbound — Marketplace", 0],
      ["Yesterday (9_28)", "ALL", "Customer Support", "Pylon Ticket Volume — Inbound — Consumer", 2],
      ["Yesterday (9_28)", "ALL", "Customer Support", "Pylon Ticket Volume — Inbound — Untagged", 1],
      ["Yesterday (9_28)", "ALL", "Customer Support", "Pylon Ticket Volume — Outbound", 2],
      ["Yesterday (9_28)", "ALL", "Customer Support", "Pylon Waiting on SF/Eng — Completed (count)", 1],
      ["Last 2bd", "ALL", "Customer Support", "Pylon BH TTFR P90 — Outbound (min)", 18],
      ["Last 2bd", "ALL", "Customer Support", "Pylon BH TTR P90 — Outbound (min)", 40],
      ["Last 2bd", "ALL", "Customer Support", "Pylon Ticket Volume — Outbound", 3],
      ["Last 2bd", "ALL", "Customer Support", "Pylon Inbound Past 1h TTR — Still Open (count)", 1],
      ["Last 2bd", "ALL", "Customer Support", "Pylon Waiting on SF/Eng (open count)", 1],
      ["Last 2bd", "ALL", "Customer Support", "Pylon Waiting on SF/Eng — Completed (count)", 0],
      ["Last 7d", "ALL", "Customer Support", "Pylon Waiting on SF/Eng — Completed (count)", 0],
      ["Last 30d", "ALL", "Customer Support", "Pylon Waiting on SF/Eng (open count)", 1],
      ["Last 30d", "ALL", "Customer Support", "Pylon Waiting on SF/Eng — Completed (count)", 2],
      ["Last 30d", "ALL", "Customer Support", "Pylon BH TTR P90 — Waiting on SF/Eng (min)", 80],
      ["Last 30d", "ALL", "Customer Support", "Pylon BH TTR P95 — Waiting on SF/Eng (min)", 90],
      ["Last 30d", "ALL", "Customer Support", "Pylon BH TTR P99 — Waiting on SF/Eng (min)", 110],
    ],
    [`${P} Pylon Metric Audit`]: [
      ["ticket_number", "title", "current_state", "created_at", "resolved", "bh_ttr_min", "was_waiting_on_sf_eng", "link", "direction", "tags", "channel", "bh_ttfr_min"],
      ["1001", "Demo portal question", "waiting_on_eng", "2026-09-28", "FALSE", "", "N", "https://example.com/tickets/1001", "Inbound", "Clinical", "Email", 4],
      ["3011", "How are the demo insoles feeling?", "closed", "2026-09-28T14:00:00Z", "TRUE", "", "N", "https://example.com/tickets/3011", "Inbound", "Consumer", "Email", 1.4],
      ["3012", "Demo foot rescan", "closed", "2026-09-28T16:00:00Z", "TRUE", "", "N", "https://example.com/tickets/3012", "Inbound", "Consumer", "Chat", 0.5],
      ["3013", "Demo unsubscribe", "on_hold", "2026-09-28T17:00:00Z", "FALSE", "", "N", "https://example.com/tickets/3013", "Inbound", "Needs Classification", "Email", ""],
      ["2001", "Demo outbound follow-up", "closed", "2026-09-28T15:00:00Z", "TRUE", 20, "N", "https://example.com/tickets/2001", "Outbound"],
      ["2002", "Demo outbound clinic call", "closed", "2026-09-28T18:00:00Z", "TRUE", 35, "N", "https://example.com/tickets/2002", "Outbound"],
      ["1002", "Demo scan delay", "closed", "2026-09-10", "TRUE", 80, "Y", "https://example.com/tickets/1002"],
      ["1003", "Demo shipping note", "closed", "2026-09-12", "TRUE", 120, "Y", "https://example.com/tickets/1003"],
      ["1004", "Demo status check", "closed", "2026-09-11", "TRUE", 40, "N", "https://example.com/tickets/1004"],
      ["1005", "Demo old close", "closed", "2026-08-01", "TRUE", 500, "Y", "https://example.com/tickets/1005"],
    ],
    // One row per insole behind the Quality percents above (sits after Notes on the real pack).
    [`${P} Quality Detail`]: [
      ["timeframe", "factory", "metric", "po_number", "workbench_id", "order_id", "side", "company_name", "device_type", "printer_numbers", "sources", "rejection_reasons"],
      ["Last 2d", "SOLEFORGE", "Overall Reject Rate", "demo-q-1", "wb-demo-q-1", "ord-q-1", "Left", "Sample Clinic A", "Form", "P3", "QC", "Delamination"],
      ["Last 2d", "SOLEFORGE", "Overall Reject Rate", "demo-q-1", "wb-demo-q-1", "ord-q-1", "Right", "Sample Clinic A", "Form", "P3", "QC", "Delamination"],
      ["Last 2d", "SOLEFORGE", "Overall Reject Rate", "demo-q-2", "wb-demo-q-2", "ord-q-2", "Left", "Demo Orthotics", "Sport", "P7", "Post-print QA", "Warped base"],
      ["Last 2d", "SOLEFORGE", "Printing Scrap %", "demo-q-3", "wb-demo-q-3", "ord-q-3", "Right", "Example Foot Care", "Form", "P2", "Printing", "Layer shift"],
      ["Last 2d", "SOLEFORGE", "Printing Scrap %", "demo-q-4", "", "ord-q-4", "Left", "Sample Clinic B", "Form", "P5", "Printing", "Nozzle clog"],
      ["Last 2d", "SOLEMATE", "Overall Reject Rate", "demo-q-5", "wb-demo-q-5", "ord-q-5", "Left", "Sample Clinic B", "Form", "P11", "QC", "Top cover bubble"],
      ["Last 2d", "SOLEMATE", "Overall Reject Rate", "demo-q-6", "wb-demo-q-6", "ord-q-6", "Right", "Demo Orthotics", "Sport", "P12", "Shipping", "Wrong size"],
      ["Last 7d", "SOLEMATE", "Scrap %", "demo-q-7", "wb-demo-q-7", "ord-q-7", "Left", "Sample Clinic A", "Form", "P11", "Printing", "Layer shift"],
      ["Last 7d", "SOLEMATE", "Scrap %", "demo-q-7", "wb-demo-q-7", "ord-q-7", "Right", "Sample Clinic A", "Form", "P11", "Printing", "Layer shift"],
      ["Last 7d", "SOLEMATE", "Scrap %", "demo-q-8", "wb-demo-q-8", "ord-q-8", "Left", "Example Foot Care", "Sport", "P14", "Post-print QA", "Warped base"],
    ],
    [`${P} Delinquency by Station`]: [
      ["factory", "station_group", "status", "wip", "customer_overdue", "Step overdue", "due_today", "on_track", "completed_yesterday", "completed_2_days_ago", "rejected_yesterday", "rejected_2_days_ago"],
      ["SOLEFORGE", "Design", "SoleGen QC", 2, 2, 0, 0, 2, 0, 0, 0, 0],
      ["SOLEFORGE", "Printing", "PRINTING — Not Queued", 4, 0, 2, 1, 1, 3, 2, 1, 0],
      ["SOLEFORGE", "Production", "NEEDS_FINISHING", 3, 0, 2, 1, 0, 2, 1, 0, 0],
      ["SOLEFORGE", "Production", "NEEDS_QUALITY_CONTROL", 2, 0, 1, 1, 0, 1, 0, 1, 0],
      ["SOLEFORGE", "Shipping", "Needs Shipping", 1, 0, 0, 0, 1, 2, 1, 0, 0],
      ["SOLEMATE", "Printing", "PRINTING — Not Queued", 5, 1, 3, 1, 1, 4, 3, 0, 1],
      ["SOLEMATE", "Production", "NEEDS_GLUING", 3, 0, 2, 0, 1, 2, 2, 0, 0],
      ["SOLEMATE", "Production", "POST_PRINT_QA", 2, 1, 0, 1, 1, 1, 1, 0, 0],
      ["Unassigned", "Design", "Foot Model Design", 2, 0, 0, 1, 1, 0, 0, 0, 0],
      ["Unassigned", "On Hold", "On Hold External", 2, 0, 2, 0, 0, 0, 0, 0, 0],
    ],
    [`${P} Delinquency Detail`]: [["factory", "station_group", "status", "bucket_kind", "event_date", "po_number", "workbench_id", "order_id", "company_name", "customer_overdue", "classification", "days_past_step_due", "rework_category", "go_live", "step_start", "step_due_date"]],
    [`${P} OTS Report`]: [
      ["timeframe (based on completion date)", "factory", "step_overdue_stations", "rework_type", "ship_classification", "is_shoe_shipment", "po_number", "company_name", "created_reason", "is_rushed", "shoe_size", "shoe_gender", "go_live_date", "completed_date", "committed_delivery", "total_biz_days", "bd_over_sla", "tracking_status", "Notes", "workbench_id"],
      ["Last 2d", "SOLEMATE", "PRINTING", "Reprint x2", "1BD_LATE", "FALSE", "demo-late-1", "Sample Clinic A", "New", "FALSE", "9", "M", "9/18/2026", "9/26/2026", "9/25/2026", "6", "1", "Delivered", "", "wb-demo-late-1"],
      ["Last 2d", "SOLEMATE", "", "", "1BD_LATE", "FALSE", "demo-late-2", "Sample Clinic B", "Replacement", "TRUE", "7.5", "F", "9/19/2026", "9/26/2026", "9/25/2026", "5", "1", "In transit", "", "wb-demo-late-2"],
      ["Last 2d", "SOLEFORGE", "", "", "ON_TIME", "TRUE", "demo-ontime-1", "Demo Orthotics", "New", "FALSE", "10", "M", "9/20/2026", "9/26/2026", "9/26/2026", "4", "0", "Delivered", "", "wb-demo-ontime-1"],
      ["Last 2d", "SOLEFORGE", "NEEDS_GLUING", "Rework", "2BD+_LATE", "FALSE", "demo-late-3", "Example Foot Care", "New", "FALSE", "11", "M", "9/15/2026", "9/26/2026", "9/23/2026", "9", "3", "Delivered", "", "wb-demo-late-3"],
      ["Last 7d", "SOLEMATE", "", "", "1BD_LATE", "FALSE", "demo-should-not-open", "Sample Clinic A", "New", "FALSE", "8", "F", "9/12/2026", "9/23/2026", "9/22/2026", "7", "1", "Delivered", "", "wb-no"],
      ["Last 7d", "SOLEFORGE", "", "", "1BD_EARLY", "FALSE", "demo-early-1", "Sample Clinic B", "New", "TRUE", "9.5", "M", "9/14/2026", "9/22/2026", "9/23/2026", "6", "-1", "Delivered", "", "wb-demo-early-1"],
      ["Last 30d", "SOLEMATE", "", "Redesign", "ON_TIME", "FALSE", "demo-ontime-2", "Demo Orthotics", "Replacement", "FALSE", "12", "M", "9/1/2026", "9/9/2026", "9/9/2026", "6", "0", "Delivered", "", "wb-demo-ontime-2"],
    ],
    [`${P} Prev Day by Person`]: [
      ["lane_name", "station_group", "station", "facility", "completed_by", "target", "*9/17", "9/18", "9/21", "9/22", "9/23", "9/24", "9/25", "9/28", "9/29", "total_qty", "avg_daily_qty", "avg_min_per_insole"],
      ["Form", "Production", "NEEDS_GLUING", "", "alex.rivera@example.com", 225, "30 (1h 20m)", "34 (1h 28m)", "36 (1h 32m)", "30 (1h 18m)", "40 (1h 40m)", "42 (1h 44m)", "44 (1h 50m)", "50 (2h 4m)", "99 (4h 0m)", 306, 38.3, 2.4],
      ["Sport", "Production", "NEEDS_GLUING", "", "alex.rivera@example.com", 225, "20 (50m)", "22 (54m)", "22 (52m)", "19 (48m)", "25 (1h 2m)", "26 (1h 4m)", "28 (1h 8m)", "36 (1h 20m)", "1 (5m)", 198, 24.8, 2.2],
      ["Form", "Production", "NEEDS_GLUING", "", "jordan.lee@example.com", 225, "80 (3h 10m)", "76 (3h 2m)", "74 (2h 58m)", "70 (2h 50m)", "68 (2h 44m)", "66 (2h 40m)", "68 (2h 42m)", "71 (2h 48m)", "5 (20m)", 573, 71.6, 2.4],
      ["Form", "Production", "NEEDS_GLUING", "", "sam.patel@example.com", 225, "40 (1h 40m)", "44 (1h 48m)", "50 (2h 0m)", "55 (2h 10m)", "58 (2h 16m)", "60 (2h 20m)", "62 (2h 24m)", "64 (2h 28m)", "3 (10m)", 433, 54.1, 2.3],
      ["Form", "Production", "NEEDS_GLUING", "", "riley.chen@example.com", 225, "22 (1h 0m)", "28 (1h 10m)", "30 (1h 14m)", "33 (1h 18m)", "36 (1h 24m)", "38 (1h 28m)", "39 (1h 30m)", "40 (1h 32m)", "2 (8m)", 266, 33.3, 2.4],
      ["Form", "Production", "NEEDS_GLUING", "", "morgan.diaz@example.com", 225, "12 (36m)", "16 (44m)", "18 (48m)", "20 (52m)", "22 (56m)", "24 (1h 0m)", "25 (1h 2m)", "22 (54m)", "1 (4m)", 159, 19.9, 2.5],
      ["Form", "Production", "NEEDS_GLUING", "", "idle.zero@example.com", 225, "10 (30m)", "8 (24m)", "6 (18m)", "4 (12m)", "2 (8m)", "1 (4m)", "1 (4m)", "", "40 (1h 0m)", 32, 4, 2.5],
      ["Form", "Production", "NEEDS_FINISHING", "", "casey.nguyen@example.com", 225, "30 (1h 20m)", "32 (1h 24m)", "36 (1h 32m)", "40 (1h 40m)", "38 (1h 36m)", "42 (1h 46m)", "40 (1h 42m)", "44 (1h 52m)", "9 (20m)", 302, 37.8, 2.4],
      ["Form", "Production", "NEEDS_FINISHING", "", "alex.rivera@example.com", 225, "12 (40m)", "14 (44m)", "16 (48m)", "18 (52m)", "15 (46m)", "22 (1h 4m)", "26 (1h 12m)", "30 (1h 18m)", "7 (15m)", 153, 19.1, 2.6],
      ["Form", "Production", "NEEDS_FINISHING", "", "quinn.brooks@example.com", 225, "8 (28m)", "10 (32m)", "9 (30m)", "11 (34m)", "12 (36m)", "10 (32m)", "14 (40m)", "12 (36m)", "4 (10m)", 86, 10.8, 3.1],
      ["Ship", "Shipping", "NEEDS_SHIPPING", "", "devon.shaw@example.com", 225, "", "", 4, 6, 8, 5, 10, 15, 99, 48, 6, ""],
      ["Form", "Design", "Design", "", "preethy.nair@example.com", 225, "", "", "", "", "", "", "", "40 (1h 20m)", "", 40, 40, 2],
      ["Form", "Design", "Design", "", "other.designer@example.com", 225, "", "", "", "", "", "", "", "10 (20m)", "", 10, 10, 2],
      ["Form", "Printing", "Printing", "SOLEFORGE", "Unknown", 225, "", "", "", "", "", "", "", "12 (30m)", "", 12, 12, ""],
      ["Form", "Printing", "Printing", "SOLEFORGE", "sam.printer@example.com", 225, "", "", "", "", "", "", "", "20 (40m)", "", 20, 20, ""],
      ["Form", "Printing", "Printing", "SOLEFORGE", "pedro.sanchez@example.com", 225, "", "", "", "", "", "", "", "99 (2h)", "", 99, 99, ""],
      ["Form", "Printing", "Printing", "SOLEMATE", "Unknown", 225, "", "", "", "", "", "", "", "8 (20m)", "", 8, 8, ""],
      ["Form", "Printing", "Printing", "SOLEMATE", "sam.printer@example.com", 225, "", "", "", "", "", "", "", "15 (30m)", "", 15, 15, ""],
      ["Form", "Production", "NEEDS_GLUING", "", "zach.smith@example.com", 225, "", "", "", "", "", "", "", "41 (1h 20m)", "", 41, 41, 2],
      ["Form", "Production", "NEEDS_GLUING", "", "varun.addagulla+justiun.farrier@example.com", 225, "", "", "", "", "", "", "", "22 (40m)", "", 22, 22, 2],
      ["Form", "Production", "NEEDS_GLUING", "", "varun.addagulla+daniel.raines@hikemedical.com", 225, "", "", "", "", "", "", "", "15 (30m)", "", 15, 15, 2],
      ["Form", "Production", "NEEDS_GLUING", "", "varun.addagulla@example.com", 225, "", "", "", "", "", "", "", "88 (2h)", "", 88, 88, 2],
      ["Form", "Production", "NEEDS_GLUING", "", "jessica.stewart@example.com", 225, "", "", "", "", "", "", "", "63 (2h)", "", 63, 63, 2],
      ["Form", "Production", "NEEDS_GLUING", "", "vmakena@example.com", 225, "", "", "", "", "", "", "", "77 (2h)", "", 77, 77, 2],
      ["Form", "Production", "NEEDS_GLUING", "", "kept.worker+vmakena@example.com", 225, "", "", "", "", "", "", "", "8 (20m)", "", 8, 8, 2],
      ["Form", "Production", "NEEDS_GLUING", "", "eric@example.com", 225, "", "", "", "", "", "", "", "33 (1h)", "", 33, 33, 2],
      ["Form", "Production", "NEEDS_GLUING", "", "erica.stone@example.com", 225, "", "", "", "", "", "", "", "9 (20m)", "", 9, 9, 2],
      ["Form", "Production", "NEEDS_GLUING", "", "nola.brooks@example.com", 225, "", "", "", "", "", "", "", "90 (3h)", "", 90, 90, 2],
      ["Form", "Production", "NEEDS_FINISHING", "", "nola.brooks@example.com", 225, "", "", "", "", "", "", "", "60 (2h)", "", 60, 60, 2],
      ["Form", "Production", "NEEDS_FINISHING", "", "yatesh.makena+james.burhans@example.com", 225, "", "", "", "", "", "", "", "54 (3h 57m)", "", 54, 54, 2],
      ["Form", "Production", "NEEDS_GLUING", "", "aankala+mcbryde@example.com", 225, "", "", "", "", "", "", "", "27 (1h)", "", 27, 27, 2],
      ["Form", "Production", "NEEDS_GLUING", "", "yatesh.makena+aria.cole@example.com", 225, "", "", "", "", "", "", "", "11 (30m)", "", 11, 11, 2],
      ["Form", "Production", "NEEDS_GLUING", "", "olivia.seidel@example.com", 225, "", "", "", "", "12 (30m)", "18 (40m)", "20 (50m)", "40 (1h 40m)", "", 90, 22.5, 2],
      ["Form", "Production", "NEEDS_FINISHING", "", "yatesh.makena+olivia.seidel@example.com", 225, "", "", "", "", "8 (20m)", "10 (24m)", "15 (36m)", "35 (1h 20m)", "", 68, 17, 2],
    ],
    [`${P} On Hold External Detail`]: [
      ["Factory", "PO Number", "Patient", "Language Preference", "Clinician", "Clinician Email", "Clinician Phone", "Company", "Held From", "Hold Kind", "Hold Reason", "Hold Placed On", "Days On Hold", "step_overdue_at", "authorization_date", "Placed By", "Placed By Email"],
      ["SOLEMATE", "demo-hold-1", "Demo Patient A", "English", "Casey Nguyen", "casey.nguyen@example.com", "555-0101", "Sample Clinic A", "NEEDS_GLUING", "Auth Flip", "", "9/12/2026", 14, "", "9/2/2026", "", ""],
      ["SOLEFORGE", "demo-hold-2", "Demo Patient B", "Spanish", "Jordan Lee", "jordan.lee@example.com", "555-0102", "Sample Clinic B", "NEEDS_FINISHING", "Manual", "Waiting on clinic photos", "9/28/2026", 3, "", "9/20/2026", "Sam Patel", "sam.patel@example.com"],
      ["SOLEMATE", "demo-hold-2b", "Demo Patient B2", "English", "Jordan Lee", "jordan.lee@example.com", "555-0102", "Sample Clinic B", "NEEDS_GLUING", "Manual", "Waiting on clinic photos", "9/28/2026", 1, "", "9/20/2026", "Sam Patel", "sam.patel@example.com"],
      ["SOLEFORGE", "demo-hold-3", "Demo Patient C", "English", "Riley Chen", "riley.chen@example.com", "555-0103", "Demo Orthotics", "NEEDS_SHIPPING", "Manual", "Other: clinic asked to pause", "9/20/2026", 9, "", "9/10/2026", "Alex Rivera", "alex.rivera@example.com"],
      ["SOLEMATE", "demo-hold-4", "Demo Patient D", "English", "Quinn Brooks", "quinn.brooks@example.com", "555-0104", "Example Foot Care", "DRAFT", "Auth Flip", "", "9/1/2026", 22, "", "8/28/2026", "", ""],
      ["SOLEFORGE", "demo-hold-5", "Demo Patient E", "Spanish", "Morgan Diaz", "morgan.diaz@example.com", "555-0105", "Sample Clinic A", "NEEDS_MANUFACTURING", "Manual", "Scan unreadable", "9/26/2026", 5, "", "9/18/2026", "Jordan Lee", "jordan.lee@example.com"],
      ["SOLEFORGE", "demo-hanger-6", "Demo Patient Hold H", "English", "Demo Clinician P", "demo.clinician.p@example.com", "555-0191", "Example Foot Care", "NEEDS_GLUING", "Manual", "Clinic asked to pause", "9/26/2026", 4, "", "9/10/2026", "Demo Clinician P", "demo.clinician.p@example.com"],
      ["SOLEFORGE", "demo-formotion-5", "Demo Patient Formotion B", "English", "Demo Clinician B", "demo.clinician.b@example.com", "555-0192", "Formotion", "NEEDS_FINISHING", "Auth Flip", "", "9/22/2026", 6, "", "9/2/2026", "", ""],
      ["SOLEMATE", "demo-other-nw-6", "Demo Patient Northwind", "English", "Demo Clinician I", "demo.clinician.i@example.com", "555-0193", "Northwind Clinic", "NEEDS_GLUING", "Manual", "Waiting on a scan", "9/24/2026", 2, "", "9/9/2026", "Demo Clinician I", "demo.clinician.i@example.com"],
      ["SOLEMATE", "demo-hold-only-hanger", "Demo Patient Hold Only H", "English", "Demo Clinician Q", "demo.q@example.com", "555-0194", "Hanger Clinic", "NEEDS_GLUING", "Manual", "Clinic asked to pause", "9/20/2026", 8, "", "9/1/2026", "", ""],
      ["SOLEFORGE", "demo-hold-only-union", "Demo Patient Hold Only U", "English", "Demo Clinician R", "demo.r@example.com", "555-0195", "Union Orthotics and Prosthetics", "NEEDS_FINISHING", "Manual", "Waiting on photos", "9/21/2026", 5, "", "9/2/2026", "", ""],
      ["SOLEMATE", "demo-hold-only-formotion", "Demo Patient Hold Only F", "English", "Demo Clinician S", "demo.s@example.com", "555-0196", "ForMotion Clinic", "NEEDS_GLUING", "Auth Flip", "", "9/18/2026", 9, "", "9/3/2026", "", ""],
      ["SOLEFORGE", "demo-hold-only-elizur", "Demo Patient Hold Only E", "English", "Demo Clinician T", "demo.t@example.com", "555-0197", "Elizur", "NEEDS_SHIPPING", "Manual", "Scan unreadable", "9/19/2026", 4, "", "9/4/2026", "", ""],
      ["SOLEMATE", "demo-hold-only-horizon", "Demo Patient Hold Only Z", "English", "Demo Clinician U", "demo.u@example.com", "555-0198", "Horizon Prosthetics", "NEEDS_FINISHING", "Manual", "Clinic asked to pause", "9/17/2026", 6, "", "9/5/2026", "", ""],
      ["SOLEFORGE", "demo-hold-only-upperline", "Demo Patient Hold Only Y", "English", "Demo Clinician V", "demo.v@example.com", "555-0199", "Upperline Health, Inc", "NEEDS_GLUING", "Auth Flip", "", "9/16/2026", 7, "", "9/6/2026", "", ""],
      ["SOLEMATE", "demo-hold-print-d1", "Demo Patient Print Day 1", "English", "Demo Clinician W", "demo.w@example.com", "555-0201", "Sample Clinic A", "PRINTING", "Manual", "Waiting on a file", "9/28/2026", 1, "", "9/20/2026", "Sam Patel", "sam.patel@example.com"],
      ["SOLEFORGE", "demo-hold-qa-d1", "Demo Patient QA Day 1", "English", "Demo Clinician X", "demo.x@example.com", "555-0202", "Sample Clinic B", "POST_PRINT_QA", "Manual", "Cover check", "9/28/2026", 1, "", "9/21/2026", "Alex Rivera", "alex.rivera@example.com"],
      ["SOLEMATE", "demo-hold-glue-d12", "Demo Patient Glue Day 12", "English", "Demo Clinician Y", "demo.y@example.com", "555-0203", "Demo Orthotics", "NEEDS_GLUING", "Manual", "Clinic has not replied", "9/10/2026", 12, "", "9/1/2026", "Jordan Lee", "jordan.lee@example.com"],
      ["SOLEFORGE", "demo-hold-ship-d11", "Demo Patient Ship Day 11", "English", "Demo Clinician Z", "demo.z@example.com", "555-0204", "Example Foot Care", "NEEDS_SHIPPING", "Manual", "Address confirmation", "9/12/2026", 11, "", "9/2/2026", "Riley Chen", "riley.chen@example.com"],
      ["SOLEMATE", "demo-hold-auth-d1", "Demo Patient Auth Day 1", "English", "Demo Clinician AA", "demo.aa@example.com", "555-0205", "Sample Clinic A", "PRINTING", "Auth Flip", "", "9/28/2026", 1, "", "9/20/2026", "", ""],
      ["SOLEFORGE", "demo-hold-auth-d15", "Demo Patient Auth Day 15", "English", "Demo Clinician AB", "demo.ab@example.com", "555-0206", "Sample Clinic B", "NEEDS_FINISHING", "Auth Flip", "", "9/5/2026", 15, "", "8/20/2026", "", ""],
    ],
    [`${P} Hanger Day 3+ TAT`]: [
      ["Factory", "PO Number", "Company", "Station", "Days", "workbench_id"],
      ["SOLEMATE", "demo-hanger-3", "Sample Clinic A", "NEEDS_GLUING", 3, "wb-demo-hanger-3"],
      ["SOLEFORGE", "demo-hanger-4", "Sample Clinic B", "NEEDS_FINISHING", 4, "wb-demo-hanger-4"],
      ["SOLEMATE", "demo-hanger-5", "Demo Orthotics", "NEEDS_SHIPPING", 5, "wb-demo-hanger-5"],
      ["SOLEFORGE", "demo-hanger-6", "Example Foot Care", "NEEDS_GLUING", 6, "wb-demo-hanger-6"],
      ["SOLEMATE", "demo-hanger-8", "Sample Clinic A", "NEEDS_FINISHING", 8, "wb-demo-hanger-8"],
    ],
    [`${P} Kempf Day 3+ TAT`]: [
      ["Factory", "PO Number", "Company", "Station", "Days", "workbench_id"],
      ["SOLEFORGE", "demo-union-3", "Sample Clinic B", "NEEDS_GLUING", 3, "wb-demo-union-3"],
      ["SOLEMATE", "demo-union-4", "Demo Orthotics", "NEEDS_FINISHING", 4, "wb-demo-union-4"],
      ["SOLEFORGE", "demo-union-5", "Example Foot Care", "NEEDS_SHIPPING", 5, "wb-demo-union-5"],
      ["SOLEMATE", "demo-union-7", "Sample Clinic A", "NEEDS_GLUING", 7, "wb-demo-union-7"],
    ],
    [`${P} Formotion Day 3+ TAT`]: [
      ["tat_business_day", "factory", "station_group", "station", "po_number", "shoe_order", "patient_name", "clinician_name", "sub_status", "rework_category", "is_rushed", "days_in_current_step", "authorization_status", "authorization_date", "go_live", "station_entered", "committed_delivery", "is_on_hold", "workbench_id"],
      [3, "SOLEMATE", "Production", "NEEDS_GLUING", "demo-formotion-3", "No", "Demo Patient Formotion A", "Demo Clinician A", "NEEDS_GLUING", "", "FALSE", 1, "Authorized", "9/1/2026", "8/20/2026", "9/20/2026", "9/28/2026", "FALSE", "wb-demo-formotion-3"],
      [5, "SOLEFORGE", "Production", "NEEDS_FINISHING", "demo-formotion-5", "Yes", "Demo Patient Formotion B", "Demo Clinician B", "NEEDS_FINISHING", "", "TRUE", 2, "Authorized", "9/2/2026", "8/21/2026", "9/21/2026", "9/28/2026", "FALSE", "wb-demo-formotion-5"],
    ],
    [`${P} Elizur Day 3+ TAT`]: [
      ["tat_business_day", "factory", "station_group", "station", "po_number", "shoe_order", "patient_name", "clinician_name", "sub_status", "rework_category", "is_rushed", "days_in_current_step", "authorization_status", "authorization_date", "go_live", "station_entered", "committed_delivery", "is_on_hold", "workbench_id"],
      [4, "SOLEMATE", "Production", "NEEDS_GLUING", "demo-elizur-4", "No", "Demo Patient Elizur A", "Demo Clinician C", "NEEDS_GLUING", "", "FALSE", 1, "Authorized", "9/3/2026", "8/22/2026", "9/22/2026", "9/28/2026", "FALSE", "wb-demo-elizur-4"],
      [6, "SOLEFORGE", "Production", "NEEDS_SHIPPING", "demo-elizur-6", "No", "Demo Patient Elizur B", "Demo Clinician D", "NEEDS_SHIPPING", "", "FALSE", 3, "Authorized", "9/4/2026", "8/23/2026", "9/23/2026", "9/28/2026", "FALSE", "wb-demo-elizur-6"],
    ],
    [`${P} Horizon Day 3+ TAT`]: [
      ["tat_business_day", "factory", "station_group", "station", "po_number", "shoe_order", "patient_name", "clinician_name", "sub_status", "rework_category", "is_rushed", "days_in_current_step", "authorization_status", "authorization_date", "go_live", "station_entered", "committed_delivery", "is_on_hold", "workbench_id"],
      [3, "SOLEFORGE", "Production", "NEEDS_FINISHING", "demo-horizon-3", "No", "Demo Patient Horizon A", "Demo Clinician E", "NEEDS_FINISHING", "", "FALSE", 1, "Authorized", "9/5/2026", "8/24/2026", "9/24/2026", "9/28/2026", "FALSE", "wb-demo-horizon-3"],
      [8, "SOLEMATE", "Production", "NEEDS_GLUING", "demo-horizon-8", "Yes", "Demo Patient Horizon B", "Demo Clinician F", "NEEDS_GLUING", "", "TRUE", 4, "Authorized", "9/6/2026", "8/25/2026", "9/25/2026", "9/28/2026", "FALSE", "wb-demo-horizon-8"],
    ],
    [`${P} Upperline Day 3+ TAT`]: [
      ["tat_business_day", "factory", "station_group", "station", "po_number", "shoe_order", "patient_name", "clinician_name", "sub_status", "rework_category", "is_rushed", "days_in_current_step", "authorization_status", "authorization_date", "go_live", "station_entered", "committed_delivery", "is_on_hold", "workbench_id"],
      [4, "SOLEMATE", "Production", "NEEDS_GLUING", "demo-upperline-4", "No", "Demo Patient Upperline A", "Demo Clinician G", "NEEDS_GLUING", "", "FALSE", 2, "Authorized", "9/7/2026", "8/26/2026", "9/26/2026", "9/28/2026", "FALSE", "wb-demo-upperline-4"],
      [5, "SOLEFORGE", "Production", "NEEDS_FINISHING", "demo-upperline-5", "No", "Demo Patient Upperline B", "Demo Clinician H", "NEEDS_FINISHING", "", "FALSE", 1, "Authorized", "9/8/2026", "8/27/2026", "9/27/2026", "9/28/2026", "FALSE", "wb-demo-upperline-5"],
    ],
    [`${P} Curalta Day 1+ TAT`]: [
      ["tat_business_day", "factory", "station_group", "station", "po_number", "shoe_order", "patient_name", "clinician_name", "sub_status", "rework_category", "is_rushed", "days_in_current_step", "authorization_status", "authorization_date", "go_live", "station_entered", "committed_delivery", "is_on_hold", "workbench_id"],
      [4, "SOLEFORGE", "Printing", "PRINTING", "demo-curalta-4", "No", "Demo Patient Curalta A", "Demo Clinician K", "PRINTING", "", "FALSE", 1, "Authorized", "9/7/2026", "8/26/2026", "9/26/2026", "9/28/2026", "FALSE", "wb-demo-curalta-4"],
      [1, "SOLEMATE", "Design", "DRAFT", "demo-curalta-1", "No", "Demo Patient Curalta B", "Demo Clinician L", "Foot Model Design", "", "FALSE", 0, "Authorized", "9/9/2026", "8/28/2026", "9/28/2026", "9/28/2026", "FALSE", "wb-demo-curalta-1"],
    ],
    [`${P} Other Companies Day 3+`]: [
      ["company_name", "company_slug", "tat_business_day", "factory", "station_group", "station", "po_number", "shoe_order", "patient_name", "clinician_name", "sub_status", "rework_category", "is_rushed", "days_in_current_step", "authorization_status", "authorization_date", "go_live", "station_entered", "committed_delivery", "is_on_hold", "workbench_id"],
      ["Northwind Clinic", "northwind", 6, "SOLEMATE", "Production", "NEEDS_GLUING", "demo-other-nw-6", "No", "Demo Patient Northwind", "Demo Clinician I", "NEEDS_GLUING", "", "FALSE", 2, "Authorized", "9/9/2026", "8/28/2026", "9/20/2026", "9/28/2026", "FALSE", "wb-demo-other-nw-6"],
      ["Northwind Clinic", "northwind", 3, "SOLEFORGE", "Production", "NEEDS_FINISHING", "demo-other-nw-3", "Yes", "Demo Patient Northwind B", "Demo Clinician J", "NEEDS_FINISHING", "", "TRUE", 1, "Authorized", "9/10/2026", "8/29/2026", "9/21/2026", "9/28/2026", "FALSE", "wb-demo-other-nw-3"],
      ["Pebble Foot Lab", "pebble-foot", 4, "SOLEMATE", "Production", "NEEDS_SHIPPING", "demo-other-pf-4", "No", "Demo Patient Pebble", "Demo Clinician K", "NEEDS_SHIPPING", "", "FALSE", 1, "Authorized", "9/11/2026", "8/30/2026", "9/22/2026", "9/28/2026", "FALSE", "wb-demo-other-pf-4"],
      ["Sample Step Co", "sample-step", 5, "SOLEFORGE", "Production", "NEEDS_GLUING", "demo-other-ss-5", "No", "Demo Patient Sample", "Demo Clinician L", "NEEDS_GLUING", "", "FALSE", 3, "Authorized", "9/12/2026", "8/31/2026", "9/23/2026", "9/28/2026", "FALSE", "wb-demo-other-ss-5"],
      ["Northwind Clinic", "northwind", 7, "TOE_FILLER", "Design", "Anodyne Factory", "demo-other-toe", "No", "Demo Patient Toe", "Demo Clinician M", "Anodyne Factory", "", "FALSE", 2, "APPROVED", "9/13/2026", "8/20/2026", "9/18/2026", "9/28/2026", "FALSE", "wb-demo-other-toe"],
      ["Sample Step Co", "sample-step", 4, "SOLEMATE", "Production", "NEEDS_GLUING", "demo-other-pending", "No", "Demo Patient Pending", "Demo Clinician N", "NEEDS_GLUING", "", "FALSE", 1, "PENDING", "9/14/2026", "8/21/2026", "9/19/2026", "9/28/2026", "FALSE", "wb-demo-other-pending"],
      ["Hidden Toe Co", "hidden-toe", 5, "TOE_FILLER", "Design", "Anodyne Factory", "demo-other-hidden-toe", "No", "Demo Patient Hidden", "Demo Clinician O", "Anodyne Factory", "", "FALSE", 1, "APPROVED", "9/15/2026", "8/22/2026", "9/20/2026", "9/28/2026", "FALSE", "wb-demo-other-hidden-toe"],
    ],
    [`${P} Handle Colors`]: [
      ["company_name", "po_number", "workbench_id", "factory", "station_group", "status", "handle", "handle_reason", "is_rush", "shoe_order", "created_reason", "rejection_detail", "authorization_date", "go_live", "station_entered", "patient_name", "clinician"],
      ["Northwind Clinic", "demo-handle-nw-1", "wb-demo-handle-nw-1", "SOLEMATE", "Printing", "Printing", "Black", "Rush", "TRUE", "N", "New", "", "9/20/2026", "9/21/2026", "9/24/2026", "Demo Patient Handle A", "Demo Clinician A"],
      ["Northwind Clinic", "demo-handle-nw-2", "wb-demo-handle-nw-2", "SOLEFORGE", "Production", "Gluing", "Black", "Remake", "FALSE", "Y", "REMAKE", "", "9/18/2026", "9/19/2026", "9/25/2026", "Demo Patient Handle B", "Demo Clinician B"],
      ["Northwind Clinic", "demo-handle-nw-3", "wb-demo-handle-nw-3", "SOLEMATE", "Production", "Finishing", "White", "", "FALSE", "N", "New", "", "9/26/2026", "9/26/2026", "9/27/2026", "Demo Patient Handle C", "Demo Clinician C"],
      ["Pebble Foot Lab", "demo-handle-pf-1", "wb-demo-handle-pf-1", "SOLEFORGE", "Printing", "Printing", "Black", "QC reject to Print", "FALSE", "N", "New", "Demo reprint note", "9/16/2026", "9/17/2026", "9/22/2026", "Demo Patient Handle D", "Demo Clinician D"],
      ["Pebble Foot Lab", "demo-handle-pf-2", "wb-demo-handle-pf-2", "SOLEMATE", "Production", "Quality Control", "White", "", "FALSE", "Y", "New", "", "9/25/2026", "9/25/2026", "9/28/2026", "Demo Patient Handle E", "Demo Clinician E"],
      ["Sample Step Co", "demo-handle-ss-1", "wb-demo-handle-ss-1", "SOLEMATE", "Production", "Finishing", "White", "", "FALSE", "N", "New", "", "9/27/2026", "9/27/2026", "9/28/2026", "Demo Patient Handle F", "Demo Clinician F"],
      ["Sample Step Co", "demo-handle-ss-2", "wb-demo-handle-ss-2", "SOLEFORGE", "Printing", "Grinding", "Black", "Age: 4+ weekdays since auth", "FALSE", "N", "New", "", "9/14/2026", "9/15/2026", "9/23/2026", "Demo Patient Handle G", "Demo Clinician G"],
    ],
    [`${P} TAT Report`]: [
      ["timeframe", "factory", "workstation", "sla_status", "current_status", "po_number", "days_over", "company_name", "created_reason", "is_rushed", "shoe_size", "shoe_gender", "step_start", "step_end", "sla_days", "actual_biz_days", "Notes", "workbench_id"],
      ["Last 2d", "SOLEFORGE", "Printing", "MISSED", "COMPLETED", "demo-print-1", "1", "Sample Clinic A", "New", "FALSE", "9", "M", "9/22/2026", "9/25/2026", "2", "3", "", "wb-demo-print-1"],
      ["Last 2d", "SOLEMATE", "Production", "MISSED", "NEEDS_SHIPPING", "demo-prod-1", "2", "Demo Orthotics", "New", "TRUE", "10", "M", "9/19/2026", "9/25/2026", "3", "5", "", "wb-demo-prod-1"],
      ["Last 2d", "SOLEFORGE", "Printing", "MET", "COMPLETED", "demo-print-ok", "0", "Sample Clinic B", "New", "FALSE", "8", "F", "9/23/2026", "9/24/2026", "2", "1", "", "wb-demo-print-ok"],
      ["Last 2d", "SOLEMATE", "Design", "MET", "COMPLETED", "demo-design-ok", "0", "Example Foot Care", "Replacement", "FALSE", "11", "M", "9/24/2026", "9/24/2026", "1", "0", "", "wb-demo-design-ok"],
      ["Last 7d", "SOLEFORGE", "Shipping", "MISSED", "COMPLETED", "demo-ship-1", "1", "Sample Clinic A", "New", "FALSE", "7", "F", "9/18/2026", "9/22/2026", "1", "2", "", "wb-demo-ship-1"],
    ],
    Notes: [["ts", "user", "page", "level", "factory", "station_group", "status", "bucket", "po_number", "note"],
      [new Date(Date.now() - 36e5).toISOString(), "sample.user@example.com", "delinquency", "station", "SOLEFORGE", "Production", "NEEDS_FINISHING", "", "", "Two people out; second shift caught up most of it."],
      [new Date(Date.now() - 30e5).toISOString(), "sample.user@example.com", "delinquency", "po", "SOLEMATE", "Printing", "PRINTING — Not Queued", "Step overdue", "demo-300101", "Design file failure, resent to print this morning."],
      [new Date(Date.now() - 20e5).toISOString(), "another.user@example.com", "summary", "metric", "SOLEFORGE", "OTD", "Printing Compliance %", "Last 2d", "", "1 order with no design files, 2 with incorrect routing."],
    ],
  };

  // Build detail rows that reconcile with the grid above.
  const companies = ["Sample Clinic A", "Sample Clinic B", "Demo Orthotics", "Example Foot Care"];
  let seq = 300100;
  const detail = TABS[`${P} Delinquency Detail`];
  function po() { seq += 1; return `demo-${seq}`; }
  function addWip(f, sg, st, cls, co, days, rework) {
    detail.push([f, sg, st, "wip", "", po(), `wb-${seq}`, `ord-${seq}`, companies[seq % companies.length], co ? "TRUE" : "FALSE", cls, days, rework || "", "2026-09-22", "2026-09-25", cls === "DUE_TODAY" ? "2026-09-29" : "2026-09-26"]);
  }
  function addEvent(f, base, kind, n) {
    for (let i = 0; i < n; i++) detail.push([f, "", base, kind, kind.includes("yesterday") ? "2026-09-26" : "2026-09-25", po(), `wb-${seq}`, `ord-${seq}`, companies[seq % companies.length], "", "", "", "", "", "", ""]);
  }
  function base(sg, st) {
    if (sg === "Printing") return st.split(" — ")[0];
    if (["Foot Model Design", "Insole Design", "Validation Complete"].includes(st)) return "DRAFT";
    if (st === "Needs Shipping") return "NEEDS_SHIPPING";
    return st;
  }
  TABS[`${P} Delinquency by Station`].slice(1).forEach((r) => {
    const [f, sg, st, wip, co, ov, dt, ot, cy, c2, ry, r2] = r;
    let coLeft = co;
    const mk = (cls, n) => { for (let i = 0; i < n; i++) { const isCo = coLeft > 0; if (isCo) coLeft--; addWip(f, sg, st, cls, isCo, cls === "OVERDUE" ? 1 + (i % 4) : cls === "DUE_TODAY" ? 0 : -1, i === 0 && cls === "OVERDUE" ? "Reprint" : ""); } };
    mk("OVERDUE", ov); mk("DUE_TODAY", dt); mk("ON_TRACK", ot);
    const b = base(sg, st);
    addEvent(f, b, "completed_yesterday", cy); addEvent(f, b, "completed_2_days_ago", c2);
    addEvent(f, b, "rejected_yesterday", ry); addEvent(f, b, "rejected_2_days_ago", r2);
  });
  // Make the pre-seeded PO note point at a real demo row.
  const firstSolemateOverdue = detail.find((r) => r[0] === "SOLEMATE" && r[2] === "PRINTING — Not Queued" && r[10] === "OVERDUE");
  if (firstSolemateOverdue) TABS.Notes[2][8] = firstSolemateOverdue[5];
  // Two of the On Hold External POs also sit on Delinquency Detail (as they do
  // on the real pack), so the Hold page can link them to a workbench. The
  // other three have no workbench anywhere on this Sheet and stay plain text.
  detail.filter((r) => r[2] === "On Hold External" && r[3] === "wip").slice(0, 2).forEach((r, i) => {
    r[5] = `demo-hold-${i + 1}`;
    r[6] = `wb-demo-hold-${i + 1}`;
  });

  // Company Volume Trends: every week for every company, like the real tab.
  // 14 Mondays ending 9/28/2026 (the week of the 9_29 pack) plus one row for
  // the following week, which the page must not show yet.
  const VOL_SERIES = {
    "Sample Clinic A": [30, 32, 31, 35, 36, 38, 37, 40, 42, 41, 44, 46, 36, 48],
    "Sample Clinic B": [28, 30, 27, 29, 31, 28, 30, 29, 28, 31, 30, 28, 28, 30],
    "Demo Orthotics": [40, 38, 39, 36, 35, 33, 34, 30, 29, 28, 26, 25, 25, 18],
    "Example Foot Care": [20, 21, 22, 20, 23, 22, 21, 24, 22, 23, 22, 21, 22, 22],
    "Paused Demo Clinic": [15, 14, 14, 12, 12, 10, 9, 9, 8, 7, 6, 5, 4, 0],
  };
  const volTab = [["Company", "Segment", "Week", "Orders", "Prev Week", "WoW Change", "Recent 4 Weeks", "Prior 4 Weeks", "Growth"]];
  const firstMonday = Date.UTC(2026, 5, 29);
  const mdy = (t) => { const d = new Date(t); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()}`; };
  const pct = (a, b) => (b ? (((a - b) / b) * 100).toFixed(1) + "%" : "");
  const total = (arr) => arr.reduce((x, y) => x + y, 0);
  const pushVol = (co, segment, i, n, prev, recent, prior) => {
    volTab.push([co, segment, mdy(firstMonday + i * 7 * 86400000), n, prev, prev === "" ? "" : pct(n, prev), recent, prior, prior === "" ? "" : pct(recent, prior)]);
  };
  Object.keys(VOL_SERIES).forEach((co) => {
    VOL_SERIES[co].forEach((n, i) => {
      const prev = i > 0 ? VOL_SERIES[co][i - 1] : "";
      const recent = total(VOL_SERIES[co].slice(Math.max(0, i - 3), i + 1));
      const prior = i >= 4 ? total(VOL_SERIES[co].slice(Math.max(0, i - 7), i - 3)) : "";
      pushVol(co, "Clinical", i, n, prev, recent, prior);
    });
  });
  // First appears 9/21, still inside its first month on the 9/28 week.
  const newSeries = [7, 11];
  newSeries.forEach((n, j) => {
    const i = 12 + j;
    pushVol("New Demo Clinic", "Clinical", i, n, j ? newSeries[j - 1] : "", n, "");
  });
  for (let i = 0; i < 14; i++) {
    const clinical = Object.keys(VOL_SERIES).reduce((sum, co) => sum + VOL_SERIES[co][i], 0) + (i >= 12 ? newSeries[i - 12] : 0);
    const consumer = 10;
    const prevC = i > 0 ? Object.keys(VOL_SERIES).reduce((sum, co) => sum + VOL_SERIES[co][i - 1], 0) + (i - 1 >= 12 ? newSeries[i - 1 - 12] : 0) : "";
    const both = clinical + consumer;
    const diabetic = Math.round(both * 0.58);
    const functional = both - diabetic;
    const prevBoth = prevC === "" ? "" : prevC + consumer;
    const prevDiabetic = prevBoth === "" ? "" : Math.round(prevBoth * 0.58);
    const prevFunctional = prevBoth === "" ? "" : prevBoth - prevDiabetic;
    pushVol("ALL", "Clinical", i, clinical, prevC, "", "");
    pushVol("ALL", "Consumer", i, consumer, i > 0 ? consumer : "", "", "");
    pushVol("ALL", "Diabetic", i, diabetic, prevDiabetic, "", "");
    pushVol("ALL", "Functional", i, functional, prevFunctional, "", "");
  }
  volTab.push(["Sample Clinic A", "Clinical", "10/5/2026", 99, 48, "106.3%", 200, 140, "42.9%"]);
  TABS[`${P} Company Volume Trends`] = volTab;
  // Made-up SoleGen days. The Design tab reads this the same way it reads the nightly sheet.
  const solegenHead = ["Day (CT)", "Orders designed → sent to print", "Designed by SoleGen runner", "Designed by human", "Runner designs rejected by Design QC", "Human designs rejected by Design QC", "Rejected from manufacturing back to design", "Floor rejected — runner design", "Floor rejected — human design", "Manufacturing rejects by station", "Rejected back to Foot Model Design", "Runner % of sent to print", "Runner Design QC reject %", "Human Design QC reject %", "Manufacturing reject % of sent to print", "Held (external conflict)", "Sent to print — runner designs"];
  TABS[`${P} SoleGen Design Metrics`] = [
    solegenHead,
    ["Week to date (9/28 → 9/28)", 18, 11, 9, 2, 1, 1, 0, 1, "FINISHING:1", 0, "", "", "", "", 0, 10],
    ["Last 7d", 70, 48, 40, 8, 6, 3, 1, 2, "FINISHING:2, GLUING:1", 1, "", "", "", "", 0, 40],
    ["2026-09-28 (Mon)", 18, 11, 9, 2, 1, 1, 0, 1, "FINISHING:1", 0, "", "", "", "", 0, 10],
    ["2026-09-27 (Sun)", 2, 2, 0, 0, 0, 0, 0, 0, "", 0, "", "", "", "", 0, 2],
    ["2026-09-26 (Sat)", 1, 1, 0, 0, 0, 0, 0, 0, "", 0, "", "", "", "", 0, 1],
    ["2026-09-25 (Fri)", 16, 10, 8, 2, 1, 1, 1, 0, "GLUING:1", 0, "", "", "", "", 0, 9],
    ["2026-09-24 (Thu)", 14, 9, 7, 1, 1, 0, 0, 0, "", 0, "", "", "", "", 0, 8],
    ["2026-09-23 (Wed)", 15, 8, 9, 2, 2, 1, 0, 1, "FINISHING:1", 1, "", "", "", "", 0, 7],
    ["2026-09-22 (Tue)", 12, 7, 7, 1, 1, 0, 0, 0, "", 0, "", "", "", "", 0, 6],
  ];
  TABS[`${P} SoleGen Design Reasons`] = [
    ["Reason", "Runner", "Human"],
    ["Arch height", 4, 1],
    ["Offload", 1, 3],
    ["Lateral wall", 2, 1],
  ];

  // The ad-hoc "Rejections by Person by Day" workbook. Same columns the real
  // pivot writes: person, email, station, then the 7 calendar days, then Total.
  // By Reason adds rejection_reason. Counts are made up, like the rest of demo.
  const REJ = {
    "Rejections by Person by Day": [
      ["person", "person_email", "responsible_station", "Sep 23", "Sep 24", "Sep 25", "Sep 26", "Sep 27", "Sep 28", "Sep 29", "Total"],
      ["Nola Brooks", "nola.brooks@example.com", "Finishing", 0, 0, 2, 0, 0, 4, 0, 6],
      ["Alex Rivera", "alex.rivera@example.com", "Gluing", 0, 0, 0, 0, 0, 3, 0, 3],
      ["TOTAL", "", "", 0, 0, 2, 0, 0, 7, 0, 9],
    ],
    "By Reason": [
      ["person", "person_email", "responsible_station", "rejection_reason", "Sep 23", "Sep 24", "Sep 25", "Sep 26", "Sep 27", "Sep 28", "Sep 29", "Total"],
      ["Nola Brooks", "nola.brooks@example.com", "Finishing", "Improper finishing", 0, 0, 0, 0, 0, 4, 0, 4],
      ["Nola Brooks", "nola.brooks@example.com", "Finishing", "Heel roll", 0, 0, 2, 0, 0, 0, 0, 2],
      ["Alex Rivera", "alex.rivera@example.com", "Gluing", "Delamination", 0, 0, 0, 0, 0, 3, 0, 3],
      ["TOTAL", "", "", "", 0, 0, 2, 0, 0, 7, 0, 9],
    ],
  };

  const OLDER = {
    "9_28 Ops Summary": [
      ["timeframe", "factory", "category", "metric", "value"],
      ["Last 2d", "SOLEMATE", "OTD", "Older night check", 4],
    ],
    "9_28 Delinquency by Station": [
      ["factory", "station_group", "status", "wip", "customer_overdue", "Step overdue", "due_today", "on_track", "completed_yesterday", "completed_2_days_ago", "rejected_yesterday", "rejected_2_days_ago"],
      ["SOLEMATE", "Printing", "PRINTING — Not Queued", 1, 0, 0, 0, 1, 0, 0, 0, 0],
    ],
    "Notes": [["ts", "user", "page", "level", "factory", "station_group", "status", "bucket", "po_number", "note"]],
    "9_28 SoleGen Design Metrics": [
      ["Day (CT)", "Orders designed → sent to print", "Designed by SoleGen runner", "Designed by human", "Runner designs rejected by Design QC", "Human designs rejected by Design QC", "Rejected from manufacturing back to design", "Floor rejected — runner design", "Floor rejected — human design", "Manufacturing rejects by station"],
      ["2026-09-25 (Fri)", 16, 10, 8, 2, 1, 1, 1, 0, "GLUING:1"],
      ["2026-09-24 (Thu)", 14, 9, 7, 1, 1, 0, 0, 0, ""],
      ["2026-09-23 (Wed)", 15, 8, 9, 2, 2, 1, 0, 1, "FINISHING:1"],
      ["2026-09-22 (Tue)", 12, 7, 7, 1, 1, 0, 0, 0, ""],
      ["2026-09-21 (Mon)", 11, 6, 6, 1, 1, 0, 0, 0, ""],
    ],
    "9_28 SoleGen Design Reasons": [
      ["Reason", "Runner", "Human"],
      ["Arch height", 3, 1],
      ["Offload", 1, 2],
    ],
  };

  function unq(name) { return name.replace(/^'|'$/g, "").replace(/''/g, "'"); }
  // Text color runs per cell, like the real Sheet keeps them. Key: tab\trow\tcol (0-based).
  const RUNS = new Map();
  const GRID_ADDED = [];
  const tabNames = () => Object.keys(TABS);
  const colNum = (letters) => { let n = 0; for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64); return n; };

  window.OPS_STANDUP_DEMO = {
    gridAdded: GRID_ADDED,
    async handle(url, opts) {
      await new Promise((r) => setTimeout(r, 120));
      if (url.includes("/oauth2/v3/userinfo")) return { email: "you@pebblehealth.io" };
      if (url.includes("/drive/v3/files") && /Rejections by Person/i.test(decodeURIComponent(url))) {
        return { files: [{ id: "rej-demo", name: "Rejections by Person by Day", createdTime: "2026-09-29T12:00:00Z" }] };
      }
      if (url.includes("/drive/v3/files") && /Ops Standup/i.test(decodeURIComponent(url))) {
        return { files: [
          { id: "demo", name: "9_29 Ops Standup", createdTime: "2026-09-29T12:00:00Z" },
          { id: "demo-9-28", name: "9_28 Ops Standup", createdTime: "2026-09-28T12:00:00Z" },
          { id: "demo-8-15", name: "8_15 Ops Standup", createdTime: "2026-08-15T12:00:00Z" },
          { id: "stray-copy", name: "Ops Standup copy", createdTime: "2026-09-29T13:00:00Z" },
        ] };
      }
      if (/\/spreadsheets\/rej-demo\?fields=/.test(url)) {
        return { properties: { title: "Rejections by Person by Day (demo)" }, sheets: Object.keys(REJ).map((t) => ({ properties: { title: t } })) };
      }
      if (url.includes("/spreadsheets/rej-demo/values:batchGet")) {
        const ranges = [...new URL(url).searchParams.getAll("ranges")].map((t) => unq(t.split("!")[0]));
        return { valueRanges: ranges.map((t) => ({ range: `'${t}'!A1:Z`, values: REJ[t] || [] })) };
      }
      if (/\/spreadsheets\/demo\?fields=/.test(url)) {
        return { properties: { title: `${P} Ops Standup (demo)` }, sheets: tabNames().map((t, i) => ({ properties: { title: t, sheetId: i + 1, gridProperties: { columnCount: (TABS[t][0] || []).length } } })) };
      }
      if (/\/spreadsheets\/demo\?ranges=/.test(url)) {
        const ranges = [...new URL(url).searchParams.getAll("ranges")];
        const byTab = {};
        ranges.forEach((rg) => {
          const m = rg.match(/^'?(.+?)'?!([A-Z]+)(\d+):([A-Z]+)$/i);
          if (!m) return;
          const tab = unq(m[1]);
          const grid = TABS[tab] || [];
          const col = colNum(m[2]) - 1;
          const startRow = Number(m[3]) - 1;
          const rowData = [];
          for (let r = startRow; r < grid.length; r++) {
            const v = grid[r] && grid[r][col] != null ? grid[r][col] : "";
            const runs = RUNS.get(tab + "\t" + r + "\t" + col);
            rowData.push({ values: [Object.assign({ formattedValue: String(v) }, runs ? { textFormatRuns: runs } : {})] });
          }
          (byTab[tab] = byTab[tab] || []).push({ startRow: startRow, startColumn: col, rowData: rowData });
        });
        return { sheets: Object.keys(byTab).map((t) => ({ properties: { title: t }, data: byTab[t] })) };
      }
      if (url.includes(":batchUpdate")) {
        const body = opts && opts.body ? JSON.parse(opts.body) : { requests: [] };
        (body.requests || []).forEach((req) => {
          if (req.appendDimension) { GRID_ADDED.push(req.appendDimension); return; }
          const u = req.updateCells;
          if (!u) return;
          const tab = tabNames()[u.range.sheetId - 1];
          const grid = TABS[tab];
          if (!grid) return;
          const r = u.range.startRowIndex, c = u.range.startColumnIndex;
          while (grid.length <= r) grid.push([]);
          while (grid[r].length <= c) grid[r].push("");
          const cell = u.rows[0].values[0];
          grid[r][c] = cell.userEnteredValue ? cell.userEnteredValue.stringValue : "";
          if (cell.textFormatRuns && cell.textFormatRuns.length) RUNS.set(tab + "\t" + r + "\t" + c, cell.textFormatRuns);
          else RUNS.delete(tab + "\t" + r + "\t" + c);
        });
        return { replies: [{}] };
      }
      if (/\/spreadsheets\/(demo-9-28|demo-8-15)\?fields=/.test(url)) {
        const title = url.includes("demo-8-15") ? "8_15 Ops Standup" : "9_28 Ops Standup";
        const sheets = Object.keys(OLDER).map((t, i) => ({ properties: { title: t, sheetId: i + 1, gridProperties: { columnCount: (OLDER[t][0] || []).length } } }));
        return { properties: { title: title }, sheets: sheets };
      }
      if (/\/spreadsheets\/(demo-9-28|demo-8-15)\/values:batchGet/.test(url)) {
        const ranges = [...new URL(url).searchParams.getAll("ranges")].map((t) => unq(t.split("!")[0]));
        return { valueRanges: ranges.map((t) => ({ range: `'${t}'!A1:Z`, values: OLDER[t] || [] })) };
      }
      if (url.includes("/values:batchGet")) {
        const ranges = [...new URL(url).searchParams.getAll("ranges")].map((t) => unq(t.split("!")[0]));
        return { valueRanges: ranges.map((t) => ({ range: `'${t}'!A1:Z`, values: TABS[t] || [] })) };
      }
      if (url.includes(":append")) {
        const body = JSON.parse(opts.body); TABS.Notes.push(body.values[0]);
        const row = TABS.Notes.length;
        return { updates: { updatedRows: 1, updatedRange: `Notes!A${row}:J${row}` } };
      }
      if (opts && opts.method === "PUT") {
        const body = opts.body ? JSON.parse(opts.body) : null;
        const decoded = decodeURIComponent(url);
        const cell = decoded.match(/'([^']+)'!([A-Z]+)(\d+)/i);
        if (body && body.values && cell) {
          const tab = unq(cell[1]);
          const grid = TABS[tab];
          if (grid) {
            let col = 0;
            for (const ch of cell[2].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
            col -= 1;
            const row = Number(cell[3]) - 1;
            while (grid.length <= row) grid.push([]);
            while (grid[row].length <= col) grid[row].push("");
            if (body.values[0].length > 1 && tab === "Notes") grid[row] = body.values[0];
            else { grid[row][col] = body.values[0][0] == null ? "" : body.values[0][0]; RUNS.delete(tab + "\t" + row + "\t" + col); }
          }
        }
        return {};
      }
      throw new Error("demo: unhandled " + url);
    },
    afo: {
      title: "12_10 CPO Willowbrook",
      tabs: {
        "12_10 CPO Summary": [
          ["timeframe", "factory", "category", "metric", "value"],
          ["Last 2d", "CPO_WILLOWBROOK", "OTD", "Total Completed", 4],
          ["Last 2d", "CPO_WILLOWBROOK", "OTD", "OTS %", 100],
          ["Last 2d", "CPO_WILLOWBROOK", "Quality", "First Pass Yield %", 100],
        ],
        "AFO Submitted": [
          ["PO", "Company", "Patient", "Product type", "Side", "Submitted", "Clinician", "Cast", "Cast tracking ID", "Current status", "Order ID"],
          ["AFO-1001", "Sample Clinic A", "Demo Patient 1", "Thermoplastic AFO", "Left", "2026-12-10 09:15", "Dr. Sample", "3D Scan", "", "Draft", "ord-afo-1"],
          ["AFO-1002", "Sample Clinic B", "Demo Patient 2", "SMO (Plastic)", "Bilateral", "2026-12-09 14:40", "Dr. Example", "Cast mailed", "1Z999AA101", "Pre-routing", "ord-afo-2"],
        ],
        "AFO Authorized": [
          ["PO", "Company", "Patient", "Product type", "Side", "Authorized (CT)", "Submitted", "Clinician", "Current status", "Cast", "Cast tracking ID", "Business days after authorization", "Over 8 BD", "Ship ETA", "Status changed (CT)", "Order ID"],
          ["AFO-0994", "Sample Clinic A", "Demo Patient 3", "Thermoplastic AFO", "Right", "2026-11-26 11:00", "2026-11-25 16:20", "Dr. Sample", "Fabrication", "3D Scan", "", 10, "Y", "2026-12-12", "2026-12-09 10:12", "ord-afo-3"],
          ["AFO-0998", "Sample Clinic C", "Demo Patient 4", "Double Upright AFO", "Left", "2026-12-05 08:30", "2026-12-04 15:05", "Dr. Example", "CAD Mod", "3D Scan", "", 4, "N", "2026-12-16", "2026-12-08 13:45", "ord-afo-4"],
        ],
        "AFO Completed": [
          ["PO", "Company", "Patient", "Product type", "Side", "Authorized (CT)", "Submitted", "Clinician", "Shipping tracking ID", "Cast", "Cast tracking ID", "Shipped / completed (CT)", "QC inspector", "Business days auth → complete", "Order ID"],
          ["AFO-0980", "Sample Clinic B", "Demo Patient 5", "Thermoplastic AFO (Pediatric)", "Bilateral", "2026-11-28 09:00", "2026-11-27 12:10", "Dr. Sample", "1Z999BB202", "3D Scan", "", "2026-12-09 16:00", "Sample QC", 7, "ord-afo-5"],
        ],
        "AFO Notes": [
          ["Field", "Meaning"],
          ["Cast", "3D Scan or physical cast mailed to Willowbrook."],
          ["Over 8 BD", "Y when business days after authorization exceed the 8-BD SLA."],
        ],
      },
    },
    hitl: {
      title: "12_17 HITL Daily",
      tabs: {
        "Previous day": [
          ["HITL daily review: previous business day"],
          ["Report day: Tue Dec 2, 2026"],
          [],
          ["1. Cases"],
          ["", "CPO", "All except CPO", "Total"],
          ["Cases submitted (brand new)", 2, 1, 3],
          ["   of those, completed by end of the day", 1, 0, 1],
          ["All cases completed in the day (any age)", 1, 0, 1],
          ["Open at end of the day", 1, 2, 3],
          [],
          ["How the open count adds up"],
          ["", "CPO", "All except CPO", "Total"],
          ["Open at start of the day", 0, 1, 1],
          ["Plus: cases submitted", 2, 1, 3],
          ["Less: cases completed", -1, 0, -1],
          ["Equals: open at end", 1, 2, 3],
          [],
          ["2. What happened to the new cases (status at end of the day)"],
          ["", "CPO", "All except CPO", "Total"],
          ["In progress", 1, 1, 2],
          ["Completed", 1, 0, 1],
          [],
          ["3. New cases by dashboard flag (one category per case)"],
          ["", "CPO", "All except CPO", "Total"],
          ["Hike owes next move", 1, 0, 1],
          ["Errors", 0, 1, 1],
          ["Completed", 1, 0, 1],
          [],
          ["5. All clinician comments received in the day (latest per case per day)"],
          ["", "CPO", "All except CPO", "Total"],
          ["Comments", 1, 0, 1],
          ["Replied", 1, 0, 1],
        ],
        "Previous week": [
          ["HITL weekly review: last 5 business days"],
          [],
          ["1. Cases"],
          ["", "CPO", "All except CPO", "Total"],
          ["Cases submitted (brand new)", 2, 1, 3],
          ["Open at end of the week", 1, 2, 3],
        ],
        "Cases": [
          ["One row per case."],
          ["Open", "Case id", "Company", "Group", "Program", "Submitted day", "Submitted yesterday", "Submitted this week", "Open at start of yesterday", "Open at start of the week", "Completed yesterday", "Completed this week", "Submitted and completed yesterday", "Submitted and completed this week", "Open at end", "Status at end", "Flag", "Customer asked for a reply", "Has an open task", "Open tasks"],
          ["https://platform.hikemedical.com/sample-clinic/intelligence/cases/demo-a", "demo-a", "Sample Clinic A", "CPO", "Diabetic shoe compliance", "2026-12-01", "Yes", "Yes", "No", "No", "No", "No", "No", "No", "Yes", "In progress", "Hike owes next move", "No", "Yes", "Call the clinic"],
          ["https://platform.hikemedical.com/sample-clinic/intelligence/cases/demo-b", "demo-b", "Sample Clinic B", "All except CPO", "Orthosis compliance", "2026-12-01", "Yes", "Yes", "No", "No", "No", "No", "No", "No", "Yes", "In progress", "Errors", "No", "No", ""],
          ["https://platform.hikemedical.com/sample-clinic/intelligence/cases/demo-c", "demo-c", "Sample Clinic A", "CPO", "Podiatry compliance", "2026-12-02", "Yes", "Yes", "No", "No", "Yes", "Yes", "Yes", "Yes", "No", "Completed", "Completed", "No", "No", ""],
          ["https://platform.hikemedical.com/sample-clinic/intelligence/cases/demo-d", "demo-d", "Sample Clinic C", "All except CPO", "Diabetic shoe compliance", "2026-11-20", "No", "No", "Yes", "Yes", "No", "No", "No", "No", "Yes", "In progress", "On hold", "No", "No", ""],
        ],
        "Comments": [
          ["One row per comment."],
          ["Open", "Case id", "Company", "Group", "Mode", "Comment day", "On the report day", "Case submitted yesterday", "Case submitted this week", "Flag", "Replied", "Within 5 working minutes", "Working minutes"],
          ["Open", "demo-c", "Sample Clinic A", "CPO", "Team", "2026-12-02", "Yes", "Yes", "Yes", "Completed", "Yes", "Yes", 3],
          ["https://platform.hikemedical.com/sample-clinic/intelligence/cases/demo-a", "demo-a", "Sample Clinic A", "CPO", "Team", "2026-12-01", "No", "Yes", "Yes", "Hike owes next move", "Yes", "No", 40],
        ],
      },
      links: {
        Comments: [null, null, "https://platform.hikemedical.com/sample-clinic/intelligence/cases/demo-c"],
      },
    },
  };
})();
