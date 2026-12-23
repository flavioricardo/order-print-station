<?php
t_eq( true, abs( OrderPrintStation\Clock::now() - time() ) <= 1, 'Clock::now is the current time' );
