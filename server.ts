import 'dotenv/config';
import { attachFrontendAndStart, createNexusServer } from './backend/server';

const PORT = Number(process.env.PORT || 3000);

async function main() {
  const nexus = createNexusServer();
  await attachFrontendAndStart(nexus, PORT);
  console.log(`NEXUS REMOTE server listening on http://0.0.0.0:${PORT}`);
}

main().catch((err) => {
  console.error('Failed to start NEXUS REMOTE server:', err);
  process.exit(1);
});
