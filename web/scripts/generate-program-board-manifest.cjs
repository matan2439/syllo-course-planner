// Build-time metadata only: never import large/private board content into the client.
const fs = require('node:fs')
const path = require('node:path')
function shippedProgramIds(entries, boardsDir) {
  // Match the current planner's file-safe ID boundary. Prefixed IDs must remain
  // unavailable until the board/session/repository ID contract is migrated.
  return entries.filter(({ id }) => typeof id === 'string' && /^[a-z0-9_]+$/.test(id) &&
    fs.statSync(path.join(boardsDir, id + '.json'), { throwIfNoEntry: false })?.isFile())
    .map(({ id }) => id).sort()
}
if (require.main === module) {
  const root = path.resolve(__dirname, '../..')
  const entries = JSON.parse(fs.readFileSync(path.join(root, 'data/config/programs.json'), 'utf8')).programs
  const result = shippedProgramIds(entries, path.join(root, 'data/boards'))
  fs.writeFileSync(path.join(root, 'web/lib/shipped-program-boards.json'), JSON.stringify(result, null, 2) + '\n')
}
module.exports = { shippedProgramIds }
