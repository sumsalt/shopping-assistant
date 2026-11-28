/**
 * POST 创建定时下单任务
 */

import { createTaskHandler } from '../../tasks/engine/handlers'
import { timedOrderService } from '../../tasks/kinds'

export default createTaskHandler(timedOrderService)
