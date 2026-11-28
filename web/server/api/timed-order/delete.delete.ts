/**
 * DELETE 删除定时下单任务
 */

import { deleteTaskHandler } from '../../tasks/engine/handlers'
import { timedOrderService } from '../../tasks/kinds'

export default deleteTaskHandler(timedOrderService)
