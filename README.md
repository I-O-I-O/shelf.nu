# IOIO Lab – Inventory & Checkout System

An equipment borrowing and inventory platform for **IOIO Lab at Malmö University**.

We have adapted [Shelf.nu](https://github.com/Shelf-nu/shelf.nu) to help students find, borrow and return equipment, and to give teachers and teaching assistants (TAs) a better overview of the lab's inventory, loans and equipment condition.

**[Open the checkout system](https://ioiolab.netlify.app/)** · [IOIO Lab website](https://ioio.uni.mau.se/) · [IOIO Lab on LinkedIn](https://www.linkedin.com/company/linkedin.com-company-ioio-lab-malmo-university/) · [Project handoff - OneDrive](https://mah365.sharepoint.com/sites/ioio/Delade%20dokument/Forms/AllItems.aspx?id=%2Fsites%2Fioio%2FDelade%20dokument%2FGeneral%2FINVENTORY%20%2D%20Shelf%20Project%2FShelf%2FHandoff)

## About the project

IOIO Lab supports students working with interactive objects, electronics, prototyping and other technologies. The checkout system connects the equipment in the physical lab to an online inventory. Students can see what is available and where it belongs, and staff can manage the lending process.

The goal is to make the lab easier to use, especially for students who are visiting or borrowing equipment for the first time, while keeping the platform maintainable for future interns and TAs.

### What the system offers

| For students | For teachers and TAs |
| --- | --- |
| Browse and search equipment, kits and locations | Manage equipment, stock, kits and shelf locations |
| Request equipment and follow borrowing and return instructions | Review requests, manage approvals and track loans |
| View their loans and report equipment problems | Review equipment condition and reports |
| Find lab guidance in the Handbook | Maintain Handbook content and inventory information |

The IOIO adaptation also includes inventory document imports with AI-assisted suggestions for staff review, equipment images, location-based borrowing rules and communication workflows. The original Shelf project provides many of the underlying inventory features. Feature behavior and availability depend on the deployed version and assigned permissions.

## How everything connects

```mermaid
flowchart TD
    U["Student, teacher or TA"] --> N["Netlify • Public website"]
    N --> T["Tailscale Funnel • Connection to the server"]
    T --> A["Shelf application • Docker on Linux"]
    A --> D["PostgreSQL • Inventory and loan records"]
    A --> S["Supabase • Accounts and file storage"]
    A --> H["Private AI helper • Claude"]
    A --> M["Gmail / SMTP • Email"]
    S --> M
```

| Technology | Why we use it |
| --- | --- |
| Netlify | Provides the public website address and forwards web requests to our application. |
| Tailscale Funnel | Makes the selected web service accessible outside the university network without conventional inbound port forwarding. Application login and permissions still control user access. |
| Linux and Docker | Run the application and its supporting services on university hardware. |
| PostgreSQL and Prisma | Store and manage inventory, loans, locations and other structured records. |
| Supabase Auth and Storage | Manage accounts, login sessions, equipment photographs and uploaded files. |
| Claude | Assists staff with document imports and inventory suggestions; staff review the results before applying changes. |
| Gmail / SMTP | Handles configured verification, recovery and notification emails. |
| React, React Router, TypeScript and Tailwind CSS | Provide the website's interface and application logic. |
| Node.js, pnpm, Vite and Turborepo | Run, develop and build the application. |
| Vitest and Playwright | Test the code and browser workflows. |
| GitHub | Stores the source code, change history and pull requests. |

The main application and data are hosted on the Linux server, not in Netlify or GitHub. Application updates should preserve the database and uploaded files.

## Developing the system

Work in a separate development environment before making changes to the live website. An isolated Supabase instance with test accounts and sample inventory is necessary for testing login, uploads and borrowing without affecting real users.

### Requirements

- Git and a code editor (for example VS Code)
- Node.js (see the minimum version in [package.json](./package.json))
- pnpm (use the version specified in [package.json](./package.json))
- A separate, approved Supabase development environment
- Docker if using a local Supabase stack or building production images

### Start locally

```bash
git clone https://github.com/I-O-I-O/shelf.nu.git
cd shelf.nu
pnpm install --frozen-lockfile
cp -n .env.example .env
```

Configure the root `.env` file using the credentials and settings of your **development** database, Auth and Storage services. Follow the [Supabase setup guide](./apps/docs/supabase-setup.md) for database connections, email templates, storage and authentication settings.

Confirm that both database URLs point to the test environment before applying migrations.

```bash
pnpm webapp:setup
pnpm webapp:dev
```

Open the local address displayed in the terminal (normally port 3000). Local HTTPS is optional and depends on the configured certificates. See the [local development guide](./apps/docs/local-development.md) for details.

Do not use production credentials or real student records in development.

### Where to find the code

| Folder | What it contains |
| --- | --- |
| `apps/webapp/app/routes/` | Pages and request handlers |
| `apps/webapp/app/components/` | Interface components |
| `apps/webapp/app/modules/` | Inventory, borrowing and other application logic |
| `apps/webapp/app/utils/` | Shared functions |
| `packages/database/prisma/` | Database structure and migration files |
| `apps/webapp/Dockerfile.image` | Production application image |
| `apps/docs/` | Technical documentation inherited from Shelf |

### Making changes

Create a feature branch, make a small change, test it locally and open a pull request into the IOIO `main` branch. Explain what changed and how it was tested.

```bash
pnpm webapp:validate
pnpm --filter @shelf/webapp test:run
pnpm webapp:build
```

For changes to the database, prepare and test migrations in development before arranging a production release. Never reset a production database. Keep our IOIO-specific behavior when integrating changes from the original Shelf project; use a separate integration branch and review conflicts and tests before merging.

## Deployment and maintenance

The IOIO deployment is different from the original Shelf hosted deployment. The live application runs as a Docker image on the university Linux server, with separate database, authentication and storage services.

Merging a pull request does not, by itself, replace the running IOIO application. An authorized maintainer should:

1. Check the current server, confirm a verified backup and review the release.
2. Build the Docker image from the reviewed code.
3. Review and apply any required database migrations using the approved release procedure.
4. Switch the app and reconnect its dependent services while preserving persistent data.
5. Check login, borrowing, returns, file uploads, email and AI integration, and keep a rollback option.

Local combined backups are configured to preserve database records, images, documents and recovery material. An approved independent backup destination, such as shared OneDrive storage, is a future improvement. Recovery should be tested separately from production.

Use the restricted handoff instructions for the actual server access, deployment sequence and recovery steps. Never publish SSH credentials, environment files, private backup contents, student records or API keys in GitHub.

## Project handoff

The detailed IOIO documentation is kept in the university's shared storage:

[**Open the IOIO Shelf project handoff folder (SharePoint)**](https://mah365.sharepoint.com/sites/ioio/Delade%20dokument/Forms/AllItems.aspx?id=%2Fsites%2Fioio%2FDelade%20dokument%2FGeneral%2FINVENTORY%20%2D%20Shelf%20Project%2FShelf%2FHandoff)

The handoff covers development setup, deployment, technologies and accounts, maintenance, recovery, and ideas from the internship. Access is managed by the university; contact the responsible IOIO staff member if you cannot open the folder. Real service credentials belong in an approved restricted password manager, not in the repository or the handoff documents.

## Ideas for future improvements

These are directions to explore with students, teachers and TAs, not a list of features already completed.

- Make backups and recovery more reliable, including images and Handbook attachments, with an approved off-site copy.
- Improve PDF imports, AI suggestions, duplicate protection and inventory accuracy.
- Make borrowing, approvals and multi-item returns clearer, especially on phones.
- Improve account management, role permissions, overdue loan handling and email delivery.
- Create a borrowing tutorial on the About page and improve the Handbook with screenshots, videos and practical examples.
- Link location photographs, physical shelf labels and a possible lab map or 360° guide.
- Explore consumable equipment, scent inventory, teacher kit planning and TA hour reports.
- Continue testing workflows with real users and plan time for maintenance during each semester.

## Contributing and upstream

This repository is the IOIO adaptation of [Shelf.nu](https://github.com/Shelf-nu/shelf.nu). For original software documentation and contribution conventions, see [Shelf documentation](https://docs.shelf.nu/) and [CONTRIBUTING.md](./CONTRIBUTING.md).

For IOIO-specific improvements, discuss the need with lab staff, use [GitHub issues](https://github.com/I-O-I-O/shelf.nu/issues) for non-sensitive development tasks, and submit tested changes through pull requests.

## License and attribution

Credit to the Shelf.nu project and its contributors for the open-source foundation.

Shelf.nu is licensed under [AGPL-3.0](./LICENSE), with one exception.

The companion mobile app in [`apps/companion/`](./apps/companion) is **not open source**. Its source is available under the [PolyForm Internal Use License 1.0.0](./apps/companion/LICENSE). You may read, build and change it for your own organization's internal operations, but not distribute it, including through public app stores.

The license files are the binding terms.
