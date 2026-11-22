// Cashier portal entry. Mounts the cashier app into #app.
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/ordering.css';
import '../styles/pages/cashier.css';
import { startCashier } from '../ordering/cashier/app.js';

const root = document.getElementById('app');
if (root) startCashier(root);
