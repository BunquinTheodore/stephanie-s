// Customer ordering portal entry: the guest enters their table, browses the menu and orders.
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/ordering.css';
import '../styles/pages/order.css';
import { createController } from '../ordering/customer/controller.js';

const root = document.getElementById('app');
if (root) createController(root).start();
