import { REPO_URL } from './menuChrome.jsx';
import { TableIcon } from './tabletopIcons.jsx';

export function AddBotViaGithub() {
  return (
    <a
      className="hub-submit"
      href={`${REPO_URL}/blob/master/docs/BOT_GUIDE.md#submitting-your-bot`}
      target="_blank"
      rel="noopener noreferrer"
    >
      Submit a bot on GitHub
      <TableIcon name="external" />
    </a>
  );
}
