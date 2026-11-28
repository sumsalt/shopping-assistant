/**
 * POST 重新发起定时下单任务
 */

import { restartTaskHandler } from '../../tasks/engine/handlers'
import { timedOrderService } from '../../tasks/kinds'

export default restartTaskHandler(timedOrderService)
