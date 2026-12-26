This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Managing the site from Claude (MCP)

`/api/mcp` is a remote MCP server that can do what the admin panel does: list,
create, edit, publish, unpublish and delete posts, journal entries, trips and
quotes, upload images and rename tags (`src/lib/mcp/server.ts`).

To connect: in Claude, add a custom connector with the URL
`https://morganengel.com/api/mcp`, then sign in with the admin Google account
on the consent page that opens and press Allow. The admin page lists the
connections made and can disconnect each one.

How access is checked:
- Sign-in is OAuth 2.1 with PKCE. Only Claude's own callback URLs
  (`https://claude.ai/api/mcp/auth_callback`, and a localhost loopback for
  Claude Code) can be registered, so a sign-in code can't be sent elsewhere.
- The consent page only issues a code to a Google account in `ADMIN_UIDS`.
- Every MCP request needs an access token (1 hour; refresh tokens last 30 days
  and rotate on each use), and the account must still be in `ADMIN_UIDS`.
- Tokens are stored only as SHA-256 hashes (`mcpTokens`, `mcpAuthCodes`,
  `mcpGrants` in Firestore).
- HTML written through MCP has scripts, event handlers and non-YouTube iframes
  stripped before it is saved.
- Publishing and deleting are separate tools (`publish_item`, `delete_item`),
  so Claude's connector settings can require approval for just those.
