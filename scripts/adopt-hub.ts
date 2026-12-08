import {adoptStandalone} from '../services/outlet-hub/src/adoption';
const [source,destination]=process.argv.slice(2);
adoptStandalone(source,destination);
