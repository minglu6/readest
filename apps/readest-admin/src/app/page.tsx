export default function Page() {
  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 24 }}>
      <h1>Readest Admin</h1>
      <p>Backend skeleton for the Sungrow enterprise library. Admin UI lands in P1; for now use:</p>
      <ul>
        <li>
          <code>POST /api/admin/books</code> – upload (multipart)
        </li>
        <li>
          <code>GET /api/admin/books</code> – raw catalog (admin only)
        </li>
        <li>
          <code>GET /opds/v1/feed</code> – OPDS 2.0 JSON feed (user-filtered)
        </li>
        <li>
          <code>GET /opds/v1/books/:id/file</code> – acquisition redirect
        </li>
      </ul>
      <p>
        All routes require the <code>X-Mock-User</code> header. See the README for the end-to-end
        demo flow.
      </p>
    </main>
  );
}
