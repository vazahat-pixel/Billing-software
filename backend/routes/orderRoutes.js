const express = require('express');
const router = express.Router();
const orderController = require('../controllers/orderController');
const { guard } = require('../utils/featureGuard');
const { requirePermission } = require('../middlewares/permission.middleware');

router.use(guard('sales'));

const read = requirePermission('sales', 'read');
const write = requirePermission('sales', 'create');
const update = requirePermission('sales', 'update');
const remove = requirePermission('sales', 'delete');

router.get('/', read, orderController.getOrders);
router.post('/', write, orderController.createOrder);
router.put('/:id', update, orderController.updateOrder);
router.put('/:id/status', update, orderController.updateOrderStatus);
router.delete('/:id', remove, orderController.deleteOrder);

module.exports = router;
