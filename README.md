# HIVEDX project tracker

- `index.html`: dashboard, project entry, status, deadline prompts, remarks
- `tracker.html`: full sheet with Excel download
- `setup.sql`: run once in the Supabase SQL editor

No project data is kept in this repository. Both pages need the private code in their link.

Remarks that ask for a follow-up ("follow up with client till the PO is received", "pending", "need to", "chase") are repeated in the daily reminder until the remark is changed or the project is closed. A PO follow-up also stops once the status moves past PO awaited. "To be deployed" type jobs appear from 3 days before the event. The rules are in the `app.remark_items` view in `setup.sql`.
